import { Component, Mount, Subscription, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Array, Cause, Effect, Option, Queue, Schema, Stream } from 'effect'
import type { AsyncResult } from 'effect/reactivity'

import {
  type DXLinkAuthState,
  type DXLinkClient,
  type DXLinkConnectionDetails,
  DXLinkConnectionState,
  type DXLinkError,
} from '@dxfeed/dxlink-api'

import type { ChannelPlugin } from './channel/plugin'
import { type ClientBuildError, DxLinkClient, makeClientLayer } from './client'
import { ReportedError, reportError } from './domain/error'
import { FailedChannelCard } from './kit/card'
import {
  AuthState,
  ChannelEntry,
  ClientParams,
  ClientStatus,
  type ConnectionDetails,
} from './model'

/** The id of the element around one card, which a newly opened card is scrolled to. */
export const channelElementId = (channelId: string): string => `dxlink-channel-${channelId}`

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
export const readClientStatus = (client: DXLinkClient): ClientStatus => {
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

export const SessionMessage = UiSchema.TaggedEnum({
  ChangedClientStatus: { status: ClientStatus },
  ChangedAuthState: { auth: AuthState },
  ReportedClientError: { error: ReportedError },
  FailedBuildClient: { reason: Schema.String },
  FailedChannel: { channelId: Schema.String, reason: Schema.String },
})
export type SessionMessage = typeof SessionMessage.Type

/**
 * What a session tells the console: what its client reports, a client that could not be
 * built, and a channel that failed. The console keeps the status and the error log.
 */
export const SessionEvents = UiSchema.TaggedEnum({
  ChangedStatus: { status: ClientStatus },
  ChangedAuth: { auth: AuthState },
  ReportedError: { error: ReportedError },
  FailedOpen: { reason: Schema.String },
  FailedChannel: { channelId: Schema.String, reason: Schema.String },
})
export type SessionEvents = typeof SessionEvents.Type

/**
 * - `sessionId`, `params`: the session the client is built for. Read when the client is built
 *   only, so the console keys the session by `sessionId`: a new session is a new instance.
 * - `showChannels`: whether the channels area is shown, as the console's gate decides.
 * - `cards`: the console's channel cards, one plugin Channel each.
 */
export const SessionProps = Schema.Struct({
  sessionId: Schema.Finite,
  params: ClientParams,
  showChannels: Schema.Boolean,
  cards: Schema.Array(ChannelEntry),
})
export type SessionProps = typeof SessionProps.Type

/**
 * Everything the client reports, starting with its status at the moment of listening — the
 * client was already connecting by then, so a transition may have been missed.
 */
export const streamClient = (client: DXLinkClient): Stream.Stream<SessionMessage> =>
  Stream.callback<SessionMessage | DXLinkError>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const handleConnectionState = () => {
          Queue.offerUnsafe(
            queue,
            SessionMessage.ChangedClientStatus({ status: readClientStatus(client) })
          )
        }
        const handleAuthState = (auth: DXLinkAuthState) => {
          Queue.offerUnsafe(queue, SessionMessage.ChangedAuthState({ auth }))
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
    )
  ).pipe(
    Stream.mapEffect((event) =>
      '_tag' in event
        ? Effect.succeed(event)
        : Effect.map(reportError(event), (error) => SessionMessage.ReportedClientError({ error }))
    )
  )

/** Scroll a newly placed card into view once it has been painted. */
export const ScrollChannelIntoView = Mount.make('ScrollChannelIntoView', {}, (node: HTMLElement) =>
  Effect.callback<void>((resume) => {
    const frame = requestAnimationFrame(() => {
      node.scrollIntoView({ block: 'start' })
      resume(Effect.void)
    })

    return Effect.sync(() => {
      cancelAnimationFrame(frame)
    })
  }).pipe(Effect.as(Component.noop))
)

const describeFailure = (failure: AsyncResult.Failure<never, unknown>): string =>
  Option.match(Cause.findErrorOption(failure.cause), {
    onNone: () => Cause.pretty(failure.cause),
    onSome: (error) => globalThis.String(error),
  })

const describeClientFailure = (failure: AsyncResult.Failure<never, ClientBuildError>): string =>
  Option.match(Cause.findErrorOption(failure.cause), {
    onNone: () => Cause.pretty(failure.cause),
    onSome: (error) => error.reason,
  })

/**
 * The session of one client, for a set of plugins: the `Session` component, which provides
 * {@link DxLinkClient} to the channels below it, and `SessionNoDeps`, which requires it, for
 * tests.
 *
 * The client is built from props when the session mounts and closed when it unmounts, and
 * with it every channel below: the console stops rendering the session on Disconnect and
 * renders a new one, under a new key, on Connect.
 */
export const makeSession = (plugins: ReadonlyArray<ChannelPlugin>) => {
  const findPlugin = (kind: string) => Array.findFirst(plugins, (plugin) => plugin.kind === kind)

  const SessionNoDeps = Html.component({
    name: 'Session',
    props: SessionProps,
    model: Schema.Null,
    message: SessionMessage,
    events: SessionEvents,
    slots: ['toolbar', 'empty'],
  }).make({
    init: () => null,
    update: {
      ChangedClientStatus: ($, { status }) => $.emit(SessionEvents.ChangedStatus({ status })),
      ChangedAuthState: ($, { auth }) => $.emit(SessionEvents.ChangedAuth({ auth })),
      ReportedClientError: ($, { error }) => $.emit(SessionEvents.ReportedError({ error })),
      FailedBuildClient: ($, { reason }) => $.emit(SessionEvents.FailedOpen({ reason })),
      FailedChannel: ($, { channelId, reason }) =>
        $.emit(SessionEvents.FailedChannel({ channelId, reason })),
    },
    subscriptions: ({ props }) => [
      Subscription.make('client', props.sessionId, () =>
        Stream.unwrap(
          Effect.gen(function* () {
            return streamClient(yield* DxLinkClient)
          })
        )
      ),
    ],
    view: (h) =>
      h.div.class('contents').children(
        h.props.showChannels &&
          h.section
            .attr('aria-label', 'Channels')
            .class('flex flex-col gap-4')
            .children(
              h.slots.toolbar,
              Array.match(h.props.cards, {
                onEmpty: () => h.slots.empty,
                onNonEmpty: (cards) =>
                  h.div.class('flex flex-col gap-4').children(
                    Array.getSomes(
                      Array.map(cards, (card) =>
                        Option.map(findPlugin(card.kind), (plugin) =>
                          h.div
                            .key(card.id)
                            .id(channelElementId(card.id))
                            .class('scroll-mt-20')
                            .onMount(ScrollChannelIntoView())
                            .children(
                              plugin.Channel(h, {
                                key: card.id,
                                props: { channelId: card.id, config: card.config },
                                onFailure: (failure) =>
                                  SessionMessage.FailedChannel({
                                    channelId: card.id,
                                    reason: describeFailure(failure),
                                  }),
                                fallback: () =>
                                  FailedChannelCard(h, {
                                    channelId: card.id,
                                    label: plugin.label,
                                    iconPath: plugin.iconPath,
                                  }),
                              })
                            )
                        )
                      )
                    )
                  ),
              })
            )
      ),
  })

  const Session = Component.provide(
    SessionNoDeps,
    (props: SessionProps) => makeClientLayer(props.sessionId, props.params),
    {
      onFailure: (failure) =>
        SessionMessage.FailedBuildClient({ reason: describeClientFailure(failure) }),
      server: false,
    }
  )

  return { Session, SessionNoDeps }
}
