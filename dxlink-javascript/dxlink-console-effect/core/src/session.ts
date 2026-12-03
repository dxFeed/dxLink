import { Command, Component, Mount, Subscription, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Array, Cause, Effect, Layer, Option, Schema, Stream } from 'effect'
import type { AsyncResult } from 'effect/reactivity'

import { DXLinkAuthState, DXLinkConnectionState } from '@dxfeed/dxlink-api'

import { AuthForm } from './authForm'
import type { ChannelPlugin } from './channel/plugin'
import {
  type ClientBuildError,
  ClientCallError,
  type ClientReport,
  ClientReports,
  DxLinkClient,
  makeClientLayer,
} from './client'
import { ReportedError, reportError } from './domain/error'
import { FailedChannelCard } from './kit/card'
import { AuthState, ChannelEntry, ClientParams, ClientStatus, ConnectionSummary } from './model'
import { SessionPanel } from './view/sessionPanel'

/** The id of the element around one card, which a newly opened card is scrolled to. */
export const channelElementId = (channelId: string): string => `dxlink-channel-${channelId}`

/** One thing the client reported, as plain data: an error is stamped with the time it was taken. */
export const SessionReport = UiSchema.TaggedEnum({
  ChangedConnection: { status: ClientStatus },
  ChangedAuth: { auth: AuthState },
  ReportedError: { error: ReportedError },
})
export type SessionReport = typeof SessionReport.Type

/**
 * What a session knows about its client.
 *
 * - `status`: the connection, as last reported.
 * - `maybeAuth`: the auth state the client reported since its connection last changed, `None`
 *   until it reports one. The client's own getter answers `UNAUTHORIZED` before the server has
 *   said anything, so only a report counts: a server that needs no token never flashes a form.
 * - `hasAuthorized`: whether this client has ever been authorized. It keeps the channels area,
 *   and so the open cards, through a reconnect, when the same client re-opens its channels.
 */
export const SessionModel = Schema.Struct({
  status: ClientStatus,
  maybeAuth: Schema.Option(AuthState),
  hasAuthorized: Schema.Boolean,
})
export type SessionModel = typeof SessionModel.Type

export const SessionMessage = UiSchema.TaggedEnum({
  ReceivedClientReports: { reports: Schema.Array(SessionReport) },
  ClickedReconnect: {},
  SucceededReconnectClient: {},
  FailedReconnectClient: { error: ReportedError },
  ReportedAuthError: { error: ReportedError },
  FailedBuildClient: { reason: Schema.String },
  FailedChannel: { channelId: Schema.String, reason: Schema.String },
})
export type SessionMessage = typeof SessionMessage.Type

/**
 * What a session tells the console: as much of its connection as the connection panel draws,
 * what goes to the connection's error log, a client that could not be built, and a channel
 * that failed.
 */
export const SessionEvents = UiSchema.TaggedEnum({
  ChangedConnection: { connection: ConnectionSummary },
  ReportedError: { error: ReportedError },
  FailedOpen: { reason: Schema.String },
  FailedChannel: { channelId: Schema.String, reason: Schema.String },
})
export type SessionEvents = typeof SessionEvents.Type

/**
 * - `sessionId`, `params`: the session the client is built for. Read when the client is built
 *   only, so the console keys the session by `sessionId`: a new session is a new instance.
 * - `cards`: the console's channel cards, one plugin Channel each. They are the console's,
 *   because the request dialog that adds them outlives any one session.
 */
export const SessionProps = Schema.Struct({
  sessionId: Schema.Finite,
  params: ClientParams,
  cards: Schema.Array(ChannelEntry),
})
export type SessionProps = typeof SessionProps.Type

/** A session whose client has not reported yet: it is connecting. */
export const initialSessionModel = (): SessionModel => ({
  status: { connection: DXLinkConnectionState.CONNECTING, maybeDetails: Option.none() },
  maybeAuth: Option.none(),
  hasAuthorized: false,
})

/** Take one report into the Model. */
const withReport = (model: SessionModel, report: SessionReport): SessionModel =>
  SessionReport.match(report, {
    // NOTE: every connection change starts over on auth. The client sets CONNECTED just before
    // it reports AUTHORIZED, so an auth report from before the change must not be read as the
    // state of the connection that follows it.
    ChangedConnection: ({ status }) => ({ ...model, status, maybeAuth: Option.none() }),
    ChangedAuth: ({ auth }) => ({
      ...model,
      maybeAuth: Option.some(auth),
      hasAuthorized: model.hasAuthorized || auth === DXLinkAuthState.AUTHORIZED,
    }),
    ReportedError: () => model,
  })

export type SessionGate = Readonly<{
  /** The server challenges the client now: show the token form, disabled while authorizing. */
  maybeChallenge: Option.Option<Readonly<{ isAuthorizing: boolean }>>
  /** Whether the channels area is shown. */
  hasChannelsArea: boolean
  /** Whether the client is authorized now, which new actions such as adding a channel need. */
  isAuthorized: boolean
}>

/**
 * What a session shows, from what its client reported:
 *
 * - connected, and the server reported UNAUTHORIZED or AUTHORIZING for this connection → the
 *   token form. A server that rejects a cached token after a reconnect challenges again, and
 *   the form comes back even though the session was authorized before.
 * - authorized, now or earlier in this session → the channels area. It stays through a
 *   reconnect, so the open cards are kept rather than torn down on the brief flicker, but
 *   adding a channel waits for the client to be authorized again.
 * - no auth report yet → neither form nor channels.
 */
export const sessionGate = (model: SessionModel): SessionGate => {
  const isConnected = model.status.connection === DXLinkConnectionState.CONNECTED

  return {
    maybeChallenge:
      isConnected &&
      Option.exists(
        model.maybeAuth,
        (auth) => auth === DXLinkAuthState.UNAUTHORIZED || auth === DXLinkAuthState.AUTHORIZING
      )
        ? Option.some({
            isAuthorizing: Option.contains(model.maybeAuth, DXLinkAuthState.AUTHORIZING),
          })
        : Option.none(),
    hasChannelsArea: model.hasAuthorized,
    isAuthorized: isConnected && Option.contains(model.maybeAuth, DXLinkAuthState.AUTHORIZED),
  }
}

/** What the console's connection panel draws of a session. */
export const summarize = (model: SessionModel): ConnectionSummary => ({
  connection: model.status.connection,
  maybeDetails: model.status.maybeDetails,
  isAuthorized: sessionGate(model).isAuthorized,
})

const isSameSummary = Schema.toEquivalence(ConnectionSummary)

/** Ask the client of the session to reconnect. The same client re-opens its own channels. */
export class ReconnectClient extends Command.Service<ReconnectClient>()('console/ReconnectClient', {
  success: SessionMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* DxLinkClient

      return () =>
        Effect.try({
          try: () => {
            client.reconnect()
          },
          catch: (cause) => new ClientCallError({ cause }),
        }).pipe(
          Effect.as(SessionMessage.SucceededReconnectClient()),
          Effect.catch((error) =>
            Effect.map(reportError({ type: 'CONSOLE', message: error.reason }), (reported) =>
              SessionMessage.FailedReconnectClient({ error: reported })
            )
          )
        )
    })
  )
}

const toSessionReport = (report: ClientReport): Effect.Effect<SessionReport> => {
  switch (report._tag) {
    case 'ChangedConnection':
      return Effect.succeed(SessionReport.ChangedConnection({ status: report.status }))
    case 'ChangedAuth':
      return Effect.succeed(SessionReport.ChangedAuth({ auth: report.auth }))
    case 'ReportedError':
      return Effect.map(reportError(report.error), (error) =>
        SessionReport.ReportedError({ error })
      )
  }
}

/**
 * Everything the client of the session reports, from the moment its listeners were attached,
 * which is before it was asked to connect.
 *
 * What the client reports in one synchronous burst arrives as one message, so `update` never
 * renders a moment in the middle of it, such as CONNECTED a step before AUTHORIZED.
 */
export const streamClientReports: Stream.Stream<SessionMessage, never, ClientReports> =
  Stream.unwrap(
    Effect.gen(function* () {
      const queue = yield* ClientReports

      return Stream.fromQueue(queue).pipe(
        Stream.chunks,
        Stream.mapEffect((chunk) =>
          Effect.map(Effect.forEach(chunk, toSessionReport), (reports) =>
            SessionMessage.ReceivedClientReports({ reports })
          )
        )
      )
    })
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

/** What a failed component's cause says: its typed error, or the whole cause. */
export const describeFailure = (failure: AsyncResult.Failure<never, unknown>): string =>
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
 * renders a new one, under a new key, on Connect. The session owns what is live about the
 * connection: its status, the Reconnect button and the token form.
 */
export const makeSession = (plugins: ReadonlyArray<ChannelPlugin>) => {
  const findPlugin = (kind: string) => Array.findFirst(plugins, (plugin) => plugin.kind === kind)

  const SessionNoDeps = Html.component({
    name: 'Session',
    props: SessionProps,
    model: SessionModel,
    message: SessionMessage,
    events: SessionEvents,
    slots: ['toolbar', 'empty'],
  }).make({
    init: () => initialSessionModel(),
    update: {
      ReceivedClientReports: ($, { reports }) => {
        const model = Array.reduce(reports, $.model, withReport)
        const before = summarize($.model)
        const after = summarize(model)
        const events = Array.flatMap(reports, (report) =>
          report._tag === 'ReportedError'
            ? [SessionEvents.ReportedError({ error: report.error })]
            : []
        )

        return $.set(model).emit(
          ...(isSameSummary(before, after)
            ? events
            : [...events, SessionEvents.ChangedConnection({ connection: after })])
        )
      },
      ClickedReconnect: ($) =>
        $.model.status.connection === DXLinkConnectionState.CONNECTED
          ? $.run(ReconnectClient.make())
          : $.model,
      SucceededReconnectClient: ($) => $.model,
      FailedReconnectClient: ($, { error }) => $.emit(SessionEvents.ReportedError({ error })),
      ReportedAuthError: ($, { error }) => $.emit(SessionEvents.ReportedError({ error })),
      FailedBuildClient: ($, { reason }) => $.emit(SessionEvents.FailedOpen({ reason })),
      FailedChannel: ($, { channelId, reason }) =>
        $.emit(SessionEvents.FailedChannel({ channelId, reason })),
    },
    subscriptions: ({ props }) => [
      Subscription.make('client', props.sessionId, () => streamClientReports),
    ],
    view: (h, model) => {
      const gate = sessionGate(model)

      // NOTE: the panel keeps a wrapper of its own so the channels section never shifts
      // position when the panel comes and goes during a reconnect; a shift rebuilds the
      // section and remounts every channel below it, closing their protocol channels.
      return h.div.class('contents').children(
        h.div.class('contents').children(
          model.status.connection === DXLinkConnectionState.CONNECTED &&
            SessionPanel(h, {
              maybeDetails: model.status.maybeDetails,
              onReconnect: SessionMessage.ClickedReconnect(),
              isChallenged: Option.isSome(gate.maybeChallenge),
              authForm: Option.match(gate.maybeChallenge, {
                onNone: () => [],
                onSome: ({ isAuthorizing }) => [
                  AuthForm(h, {
                    key: 'auth',
                    props: { isAuthorizing },
                    onEmit: {
                      ReportedError: ({ error }) => SessionMessage.ReportedAuthError({ error }),
                    },
                  }),
                ],
              }),
            })
        ),
        gate.hasChannelsArea &&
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
      )
    },
  })

  const Session = Component.provide(
    SessionNoDeps,
    (props: SessionProps) =>
      ReconnectClient.layer.pipe(Layer.provideMerge(makeClientLayer(props.params))),
    {
      onFailure: (failure) =>
        SessionMessage.FailedBuildClient({ reason: describeClientFailure(failure) }),
      server: false,
    }
  )

  return { Session, SessionNoDeps }
}
