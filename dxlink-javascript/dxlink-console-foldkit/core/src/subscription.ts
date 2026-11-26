import {
  Array,
  Cause,
  Effect,
  Equal,
  Equivalence,
  Fiber,
  MutableHashMap,
  Option,
  Queue,
  Schema,
  Stream,
  SubscriptionRef,
} from 'effect'
import { Subscription } from 'foldkit'

import {
  type DXLinkAuthState,
  type DXLinkClient,
  type DXLinkConnectionDetails,
  DXLinkConnectionState,
  type DXLinkError,
} from '@dxfeed/dxlink-api'

import type { RegisteredChannelPlugin } from './channel/plugin'
import { type DxLinkClientService, DxLinkSession } from './client'
import { reportError } from './domain/error'
import { Message } from './message'
import { type ClientStatus, type ConnectionDetails, type Model, OpenChannel } from './model'

const toConnectionDetails = (details: DXLinkConnectionDetails): ConnectionDetails => ({
  clientVersion: details.clientVersion,
  maybeServerVersion: Option.fromNullishOr(details.serverVersion),
  maybeServerKeepaliveTimeout: Option.fromNullishOr(details.serverKeepaliveTimeout),
})

/**
 * Read the status straight off the client.
 *
 * Auth is only meaningful once connected, and details only while a connection exists, so
 * both are dropped rather than reported stale.
 */
const readClientStatus = (client: DXLinkClient): ClientStatus => {
  const connection = client.getConnectionState()

  return {
    connection,
    maybeAuth:
      connection === DXLinkConnectionState.CONNECTED
        ? Option.some(client.getAuthState())
        : Option.none(),
    maybeDetails:
      connection === DXLinkConnectionState.NOT_CONNECTED
        ? Option.none()
        : Option.some(toConnectionDetails(client.getConnectionDetails())),
  }
}

type ClientMessage =
  | typeof Message.ChangedClientStatus.Type
  | typeof Message.ChangedAuthState.Type
  | typeof Message.ReportedConnectionError.Type

/**
 * Everything the client reports, starting with its status at the moment of listening — the
 * client was already connecting by then, so a transition may have been missed.
 */
const streamClient = (client: DXLinkClient): Stream.Stream<ClientMessage> =>
  Stream.callback<ClientMessage | DXLinkError>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const handleConnectionState = () => {
          Queue.offerUnsafe(
            queue,
            Message.ChangedClientStatus({ status: readClientStatus(client) })
          )
        }
        const handleAuthState = (auth: DXLinkAuthState) => {
          Queue.offerUnsafe(queue, Message.ChangedAuthState({ auth }))
        }
        const handleError = (error: DXLinkError) => {
          Queue.offerUnsafe(queue, error)
        }

        client.addConnectionStateChangeListener(handleConnectionState)
        client.addAuthStateChangeListener(handleAuthState)
        client.addErrorListener(handleError)
        handleConnectionState()

        return { handleConnectionState, handleAuthState, handleError }
      }),
      ({ handleConnectionState, handleAuthState, handleError }) =>
        Effect.sync(() => {
          client.removeConnectionStateChangeListener(handleConnectionState)
          client.removeAuthStateChangeListener(handleAuthState)
          client.removeErrorListener(handleError)
        })
    ).pipe(Effect.flatMap(() => Effect.never))
  ).pipe(
    Stream.mapEffect((event) =>
      '_tag' in event
        ? Effect.succeed(event)
        : Effect.map(reportError(event), (error) => Message.ReportedConnectionError({ error }))
    )
  )

/**
 * What the Model's session hears when its client is not there to listen to: one error, so a
 * session that will never report anything says so instead of staying silent.
 */
const streamMissingClient: Stream.Stream<ClientMessage> = Stream.fromEffect(
  Effect.map(
    reportError({
      type: 'CONSOLE',
      message: 'The client of this session is not available; connect again.',
    }),
    (error) => Message.ReportedConnectionError({ error })
  )
)

const maybeOpenSessionId = (model: Model): Option.Option<number> =>
  model.session._tag === 'Open' ? Option.some(model.session.sessionId) : Option.none()

/** Run one scoped worker per live card. Completed workers stay indexed until their card
 * leaves the membership stream, so a sibling opening cannot restart a finished call. */
export const streamChannels = <Services>(
  plugins: ReadonlyArray<RegisteredChannelPlugin<Services>>,
  membership: Stream.Stream<ReadonlyArray<OpenChannel>>
): Stream.Stream<Message, never, Services> =>
  Stream.callback<Message, never, Services>((queue) =>
    Effect.gen(function* () {
      const workers = MutableHashMap.empty<string, Fiber.Fiber<void>>()
      const sessionScope = yield* Effect.scope

      const start = (channel: OpenChannel, plugin: RegisteredChannelPlugin<Services>) =>
        Effect.gen(function* () {
          const run = Effect.suspend(() =>
            plugin.connect(channel.model, (message) => {
              Queue.offerUnsafe(
                queue,
                Message.GotChannelMessage({ channelId: channel.id, message })
              )
            })
          ).pipe(
            Effect.scoped,
            Effect.catchCause((cause) =>
              Effect.gen(function* () {
                if (Cause.hasInterruptsOnly(cause)) {
                  return
                }
                const error = yield* reportError({
                  type: 'CHANNEL_FAILED',
                  message: `Channel ${channel.id} (${channel.kind}): ${Cause.pretty(cause)}`,
                })
                yield* Queue.offer(
                  queue,
                  Message.FailedChannelConnector({ channelId: channel.id, error })
                )
              })
            )
          )
          const fiber = yield* Effect.forkIn(run, sessionScope)
          MutableHashMap.set(workers, channel.id, fiber)
        })

      yield* Stream.runForEach(membership, (wanted) =>
        Effect.gen(function* () {
          const ids = new Set(wanted.map((channel) => channel.id))
          yield* Effect.forEach(
            Array.fromIterable(workers),
            ([id, fiber]) => {
              if (ids.has(id)) {
                return Effect.void
              }
              MutableHashMap.remove(workers, id)
              return Fiber.interrupt(fiber)
            },
            { discard: true }
          )
          yield* Effect.forEach(
            wanted,
            (channel) =>
              MutableHashMap.has(workers, channel.id)
                ? Effect.void
                : Option.match(
                    Array.findFirst(plugins, (plugin) => plugin.kind === channel.kind),
                    {
                      onNone: () => Effect.void,
                      onSome: (plugin) => start(channel, plugin),
                    }
                  ),
            { discard: true }
          )
        })
      )
    })
  )

/**
 * The session stream owns the workers. The membership entry publishes changes to the
 * desired cards without restarting that stream or reconnecting its other channels.
 */
export const makeSubscriptions = <Services>(
  plugins: ReadonlyArray<RegisteredChannelPlugin<Services>>
) =>
  Subscription.make<Model, Message, Services | DxLinkClientService>()((entry) => ({
    sessionEvents: entry(
      { maybeSessionId: Schema.Option(Schema.Finite) },
      {
        modelToDependencies: (model) => ({
          maybeSessionId: maybeOpenSessionId(model),
        }),
        dependenciesToStream: ({ maybeSessionId }) =>
          Option.match(maybeSessionId, {
            onNone: () => Stream.empty,
            onSome: (sessionId) =>
              Stream.unwrap(
                DxLinkSession.get.pipe(
                  Effect.filterOrFail(
                    (session) => session.sessionId === sessionId,
                    () => 'another session'
                  ),
                  Effect.map(({ client, membership }) =>
                    Stream.merge(
                      streamClient(client),
                      streamChannels(plugins, SubscriptionRef.changes(membership))
                    )
                  ),
                  Effect.orElseSucceed(() => streamMissingClient)
                )
              ),
          }),
      }
    ),
    channelMembership: entry(
      {
        maybeSessionId: Schema.Option(Schema.Finite),
        channels: Schema.Array(OpenChannel),
      },
      {
        modelToDependencies: (model) => ({
          maybeSessionId: maybeOpenSessionId(model),
          channels:
            model.session._tag === 'Open'
              ? model.channels
                  .filter(
                    (channel) =>
                      channel.card._tag === 'Open' &&
                      plugins.some(
                        (plugin) =>
                          plugin.kind === channel.kind && plugin.needsConnection(channel.model)
                      )
                  )
                  .map(({ id, kind, model }) => ({ id, kind, model }))
              : [],
        }),
        keepAliveEquivalence: Equivalence.make(
          (self, that) =>
            Equal.equals(self.maybeSessionId, that.maybeSessionId) &&
            self.channels.length === that.channels.length &&
            self.channels.every((channel, index) => channel.id === that.channels[index]?.id)
        ),
        dependenciesToStream: ({ maybeSessionId, channels }, _readDependencies) =>
          Option.match(maybeSessionId, {
            onNone: () => Stream.empty,
            onSome: (sessionId) =>
              Stream.fromEffect(
                DxLinkSession.get.pipe(
                  Effect.flatMap((session) =>
                    session.sessionId === sessionId
                      ? SubscriptionRef.set(session.membership, channels)
                      : Effect.void
                  ),
                  Effect.ignore
                )
              ).pipe(Stream.drain),
          }),
      }
    ),
  }))
