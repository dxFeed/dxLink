import { Command, Component, UiStruct } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Dialog } from '@effect/ui-kit'
import { Array, Effect, Layer, Option, Redacted, Schema, String } from 'effect'

import { DXLinkAuthState, DXLinkConnectionState } from '@dxfeed/dxlink-api'

import type { ChannelPlugin } from './channel/plugin'
import { SessionClients } from './client'
import type { ConsoleConfig } from './domain/config'
import { clearErrors, emptyErrorLog, prependError, reportError } from './domain/error'
import { CARD_CLASS } from './kit/style'
import {
  type ClientParams,
  type ClientStatus,
  type ConnectionField,
  type ConnectionForm,
  ConsoleMessage,
  ConsoleModel,
  ConsoleProps,
  Session,
} from './model'
import { makeSession } from './session'
import { AuthPanel } from './view/authPanel'
import { ChannelsToolbar, NoChannels } from './view/channelsArea'
import { ConnectionPanel } from './view/connectionPanel'

const NO_SESSION = 'No connection is open.'

const describeFailure = (cause: unknown): string =>
  cause instanceof Error ? cause.message : globalThis.String(cause)

/** A failure of the console itself rather than of the protocol, stamped for the error log. */
const reportConsoleFailure = (cause: unknown) =>
  reportError({ type: 'CONSOLE', message: describeFailure(cause) })

/** Ask the client of a session to reconnect. The same client re-opens its own channels. */
export class ReconnectClient extends Command.Service<ReconnectClient>()('console/ReconnectClient', {
  args: { sessionId: Schema.Finite },
  success: ConsoleMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const clients = yield* SessionClients

      return ({ sessionId }) =>
        clients.get(sessionId).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.fail(NO_SESSION),
              onSome: (client) =>
                Effect.try({ try: () => client.reconnect(), catch: describeFailure }),
            })
          ),
          Effect.as(ConsoleMessage.SucceededReconnectClient()),
          Effect.catch((cause) =>
            Effect.map(reportConsoleFailure(cause), (error) =>
              ConsoleMessage.FailedReconnectClient({ error })
            )
          )
        )
    })
  )
}

/** Hand the client of a session the token to authorize with. */
export class SetAuthToken extends Command.Service<SetAuthToken>()('console/SetAuthToken', {
  args: { sessionId: Schema.Finite, token: Schema.Redacted(Schema.String) },
  success: ConsoleMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const clients = yield* SessionClients

      return ({ sessionId, token }) =>
        clients.get(sessionId).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.fail(NO_SESSION),
              onSome: (client) =>
                Effect.try({
                  try: () => client.setAuthToken(Redacted.value(token)),
                  catch: describeFailure,
                }),
            })
          ),
          Effect.as(ConsoleMessage.SucceededSetAuthToken()),
          Effect.catch((cause) =>
            Effect.map(reportConsoleFailure(cause), (error) =>
              ConsoleMessage.FailedSetAuthToken({ error })
            )
          )
        )
    })
  )
}

/** Read the clock for a failure the console observed, so it can be logged. */
export const StampError = Command.make(
  'StampError',
  { args: { type: Schema.String, message: Schema.String } },
  ({ type, message }) =>
    Effect.map(reportError({ type, message }), (error) =>
      ConsoleMessage.CompletedStampError({ error })
    )
)

const DIGITS_ONLY = /[^0-9]/g

const toNumber = (draft: string): number => {
  const parsed = Number(draft)

  return Number.isFinite(parsed) ? parsed : 0
}

const toClientParams = (form: ConnectionForm): ClientParams => ({
  url: form.url.trim(),
  keepaliveInterval: toNumber(form.keepaliveInterval),
  keepaliveTimeout: toNumber(form.keepaliveTimeout),
  acceptKeepaliveTimeout: toNumber(form.acceptKeepalive),
})

/** The keepalive fields take seconds, so anything but a digit is dropped as it is typed. */
const updateForm = (
  form: ConnectionForm,
  field: ConnectionField,
  value: string
): ConnectionForm => {
  const digits = value.replace(DIGITS_ONLY, '')

  return UiStruct.evolve(form, {
    url: (url) => (field === 'Url' ? value : url),
    keepaliveInterval: (interval) => (field === 'KeepaliveInterval' ? digits : interval),
    keepaliveTimeout: (timeout) => (field === 'KeepaliveTimeout' ? digits : timeout),
    acceptKeepalive: (accept) => (field === 'AcceptKeepalive' ? digits : accept),
  })
}

const isAuthorized = (status: ClientStatus): boolean =>
  Option.contains(status.maybeAuth, DXLinkAuthState.AUTHORIZED)

/** The session as its client last reported it: an opening session opens on its first report. */
const withStatus = (session: Session, status: ClientStatus): Session =>
  Session.match(session, {
    Idle: () => session,
    Opening: ({ sessionId, params }) =>
      Session.Open({ sessionId, params, status, hasAuthorized: isAuthorized(status) }),
    Open: (open) =>
      Session.Open({
        sessionId: open.sessionId,
        params: open.params,
        status,
        hasAuthorized: open.hasAuthorized || isAuthorized(status),
      }),
  })

/** The session a client exists for: the one being opened or the open one. */
const maybeActiveSession = (
  session: Session
): Option.Option<Readonly<{ sessionId: number; params: ClientParams }>> =>
  Session.match(session, {
    Idle: () => Option.none(),
    Opening: ({ sessionId, params }) => Option.some({ sessionId, params }),
    Open: ({ sessionId, params }) => Option.some({ sessionId, params }),
  })

const maybeSessionId = (session: Session): Option.Option<number> =>
  Option.map(maybeActiveSession(session), ({ sessionId }) => sessionId)

type Gate = Readonly<{
  maybeAuthPanel: Option.Option<Readonly<{ isAuthorizing: boolean }>>
  hasChannelsArea: boolean
}>

/**
 * What the page shows below the connection panel:
 *  - connected and the server asks for authorization → the auth panel,
 *  - authorized, now or earlier in this session → the channels area.
 *
 * The channels area is gated on "has ever been authorized" rather than on the live state, so
 * it stays through a reconnect: the same client re-opens its channels itself, and the open
 * cards are kept instead of being torn down on the brief connection and auth flicker. While
 * the auth state is not yet known neither is shown, which keeps a token form from flashing on
 * a server that needs no authorization.
 */
export const gateOf = (session: Session): Gate =>
  Session.match(session, {
    Idle: () => ({ maybeAuthPanel: Option.none(), hasChannelsArea: false }),
    Opening: () => ({ maybeAuthPanel: Option.none(), hasChannelsArea: false }),
    Open: ({ status, hasAuthorized }) => ({
      hasChannelsArea: hasAuthorized,
      maybeAuthPanel:
        !hasAuthorized &&
        status.connection === DXLinkConnectionState.CONNECTED &&
        Option.exists(status.maybeAuth, (auth) => auth !== DXLinkAuthState.AUTHORIZED)
          ? Option.some({
              isAuthorizing: Option.contains(status.maybeAuth, DXLinkAuthState.AUTHORIZING),
            })
          : Option.none(),
    }),
  })

/**
 * Whether the configuration profile offers a channel kind. The registered plugins say which
 * services exist in this build; the profile says which of those this deployment offers.
 */
const isOffered = (config: ConsoleConfig, kind: string): boolean =>
  Option.match(config.maybeChannelKinds, {
    onNone: () => true,
    onSome: (kinds) => Array.contains(kinds, kind),
  })

/** The model of a console that has just been mounted with a configuration profile. */
export const initialConsoleModel = (config: ConsoleConfig): ConsoleModel => ({
  form: {
    url: config.wsUrl,
    keepaliveInterval: globalThis.String(config.keepalive.interval),
    keepaliveTimeout: globalThis.String(config.keepalive.timeout),
    acceptKeepalive: globalThis.String(config.keepalive.acceptTimeout),
  },
  session: Session.Idle(),
  lastSessionId: 0,
  errorLog: emptyErrorLog(),
  isErrorListOpen: false,
  authToken: Redacted.make(''),
  cards: [],
  nextChannelId: 1,
  maybeRequestKind: Option.none(),
  isRequestDialogOpen: false,
})

/**
 * Build the console for a set of channel plugins.
 *
 * The plugin list is an argument, never a default: which services exist is a composition
 * decision, and a host that leaves a channel package out never imports its code. Call it once,
 * at module level, and mount the `Console` it returns with {@link ConsoleProps}:
 * `Console(h, { props: { config } })` from a host component, or
 * `BrowserHost.mount(Console, { config }, element)`. `Console` requires nothing: it provides
 * its own Commands, every `Session` provides its client, and every plugin its own Layers.
 * `ConsoleNoDeps` requires the console's Commands, for tests.
 */
export const makeConsole = (plugins: ReadonlyArray<ChannelPlugin>) => {
  const { Session: SessionComponent, SessionNoDeps } = makeSession(plugins)
  const findPlugin = (kind: string) => Array.findFirst(plugins, (plugin) => plugin.kind === kind)

  const ConsoleDef = Html.component({
    name: 'Console',
    props: ConsoleProps,
    model: ConsoleModel,
    message: ConsoleMessage,
  })

  const closeRequestDialog = ConsoleDef.update(($) => $.evolve({ isRequestDialogOpen: false }))

  const logError = ConsoleDef.update('CompletedStampError', ($, { error }) =>
    $.evolve({ errorLog: (errorLog) => prependError(errorLog, error) })
  )

  const sessionView = ConsoleDef.fragment((h, model: ConsoleModel) => {
    const offered = Array.filter(plugins, (plugin) => isOffered(h.props.config, plugin.kind))
    const hasChannelsArea = gateOf(model.session).hasChannelsArea

    return Option.match(maybeActiveSession(model.session), {
      onNone: () => null,
      onSome: ({ sessionId, params }) =>
        SessionComponent(h, {
          key: globalThis.String(sessionId),
          props: {
            sessionId,
            params,
            showChannels: hasChannelsArea,
            cards: model.cards,
          },
          onEmit: {
            ChangedStatus: ({ status }) => ConsoleMessage.ChangedSessionStatus({ status }),
            ChangedAuth: ({ auth }) => ConsoleMessage.ChangedSessionAuth({ auth }),
            ReportedError: ({ error }) => ConsoleMessage.ReportedSessionError({ error }),
            FailedOpen: ({ reason }) => ConsoleMessage.FailedOpenSession({ reason }),
            FailedChannel: ({ channelId, reason }) =>
              ConsoleMessage.FailedSessionChannel({ channelId, reason }),
          },
          onFailure: () => ConsoleMessage.FailedSession({ reason: 'The session failed.' }),
          slots: hasChannelsArea
            ? { toolbar: ChannelsToolbar(h, offered), empty: NoChannels(h, offered) }
            : {},
        }),
    })
  })

  const requestDialog = ConsoleDef.fragment((h, model: ConsoleModel) => {
    const maybePlugin = Option.flatMap(model.maybeRequestKind, findPlugin)

    return Dialog(h, {
      props: { open: model.isRequestDialogOpen },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => ConsoleMessage.RequestedCloseRequestDialog(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.class('contents').children(
          dialog.portal(h.dialog)?.children(
            dialog.backdrop(h.div.class('fixed inset-0 bg-black/50')),
            dialog
              .viewport(h.div.class('fixed inset-0 flex items-center justify-center p-4'))
              .children(
                dialog
                  .popup(
                    h.div.class(
                      `relative flex max-h-[calc(100vh-2rem)] w-full flex-col text-zinc-900 dark:text-zinc-100 ${CARD_CLASS} shadow-xl`,
                      Option.exists(maybePlugin, (plugin) => plugin.dialogWidth === 'Wide')
                        ? 'max-w-4xl'
                        : 'max-w-xl'
                    )
                  )
                  .children(
                    dialog.title(h.h2.class('px-6 py-4 text-lg font-bold')).children(
                      Option.match(maybePlugin, {
                        onNone: () => '',
                        onSome: (plugin) => plugin.dialogTitle,
                      })
                    ),
                    h.keepAlive(
                      ({ key, props }) => isOffered(props.config, key),
                      (s) =>
                        Option.match(maybePlugin, {
                          onNone: () => null,
                          onSome: (plugin) =>
                            plugin.Request(s, {
                              key: plugin.kind,
                              onEmit: {
                                RequestedOpen: ({ config }) =>
                                  ConsoleMessage.RequestedOpenChannel({
                                    kind: plugin.kind,
                                    config,
                                  }),
                                RequestedCancel: () =>
                                  ConsoleMessage.RequestedCancelChannelRequest(),
                              },
                            }),
                        })
                    )
                  )
              )
          )
        ),
    })
  })

  const ConsoleNoDeps = ConsoleDef.make({
    init: ($) => initialConsoleModel($.props.config),
    update: {
      UpdatedConnectionField: ($, { field, value }) =>
        $.evolve({ form: (form) => updateForm(form, field, value) }),

      // NOTE: a session takes its cards with it. Dropping them, and keying the session by a
      // new id, is also what releases the old client and every live channel.
      ClickedConnect: ($) => {
        const sessionId = $.model.lastSessionId + 1

        return $.evolve({
          session: Session.Opening({ sessionId, params: toClientParams($.model.form) }),
          lastSessionId: sessionId,
          errorLog: emptyErrorLog(),
          isErrorListOpen: false,
          cards: [],
        })
      },

      ClickedReconnect: ($) =>
        Option.match(maybeSessionId($.model.session), {
          onNone: () => $.model,
          onSome: (sessionId) => $.evolve({}).run(ReconnectClient.make({ sessionId })),
        }),

      ClickedDisconnect: ($) => $.evolve({ session: Session.Idle(), cards: [] }),

      SucceededReconnectClient: ($) => $.model,

      FailedReconnectClient: ($, { error }) =>
        $.evolve({ errorLog: (errorLog) => prependError(errorLog, error) }),

      ChangedSessionStatus: ($, { status }) =>
        $.evolve({ session: (session) => withStatus(session, status) }),

      ChangedSessionAuth: ($, { auth }) =>
        $.evolve({
          session: (session) =>
            Session.match(session, {
              Idle: () => session,
              Opening: () => session,
              Open: ({ status }) =>
                withStatus(session, UiStruct.evolve(status, { maybeAuth: Option.some(auth) })),
            }),
        }),

      ReportedSessionError: ($, { error }) =>
        $.evolve({ errorLog: (errorLog) => prependError(errorLog, error) }),

      // NOTE: only a session still waiting for its client can have failed to get one.
      FailedOpenSession: ($, { reason }) =>
        $.evolve({
          session: (session) => (session._tag === 'Opening' ? Session.Idle() : session),
        }).run(StampError.make({ type: 'CONNECT_FAILED', message: reason })),

      FailedSessionChannel: ($, { channelId, reason }) =>
        $.evolve({}).run(
          StampError.make({ type: 'CHANNEL_FAILED', message: `Channel ${channelId}: ${reason}` })
        ),

      FailedSession: ($, { reason }) =>
        $.evolve({ session: Session.Idle(), cards: [] }).run(
          StampError.make({ type: 'CONSOLE', message: reason })
        ),

      CompletedStampError: logError,

      RequestedOpenConnectionErrors: ($) => $.evolve({ isErrorListOpen: true }),

      RequestedCloseConnectionErrors: ($) => $.evolve({ isErrorListOpen: false }),

      ClickedClearConnectionErrors: ($) =>
        $.evolve({ errorLog: clearErrors, isErrorListOpen: false }),

      UpdatedAuthToken: ($, { value }) => $.evolve({ authToken: value }),

      SubmittedAuthToken: ($) => {
        const token = Redacted.value($.model.authToken).trim()

        return Option.match(maybeSessionId($.model.session), {
          onNone: () => $.model,
          onSome: (sessionId) =>
            String.isEmpty(token)
              ? $.model
              : $.evolve({}).run(SetAuthToken.make({ sessionId, token: Redacted.make(token) })),
        })
      },

      SucceededSetAuthToken: ($) => $.model,

      FailedSetAuthToken: ($, { error }) =>
        $.evolve({ errorLog: (errorLog) => prependError(errorLog, error) }),

      ClickedAddChannel: ($, { kind }) =>
        $.evolve({ maybeRequestKind: Option.some(kind), isRequestDialogOpen: true }),

      RequestedCloseRequestDialog: closeRequestDialog,

      RequestedCancelChannelRequest: closeRequestDialog,

      RequestedOpenChannel: ($, { kind, config }) =>
        $.model.session._tag === 'Open'
          ? $.evolve({
              cards: Array.append({ id: globalThis.String($.model.nextChannelId), kind, config }),
              nextChannelId: (nextChannelId) => nextChannelId + 1,
              isRequestDialogOpen: false,
            })
          : $.combine(closeRequestDialog),
    },
    view: (h, model) => {
      const gate = gateOf(model.session)

      return h.div.class('flex flex-col gap-6 text-zinc-900 dark:text-zinc-100').children(
        ConnectionPanel(h, model, h.props.config),
        Option.match(gate.maybeAuthPanel, {
          onNone: () => null,
          onSome: ({ isAuthorizing }) => AuthPanel(h, model.authToken, isAuthorizing),
        }),
        sessionView(h, model),
        requestDialog(h, model)
      )
    },
  })

  const Console = Component.provide(
    ConsoleNoDeps,
    Layer.mergeAll(ReconnectClient.layer, SetAuthToken.layer).pipe(
      Layer.provideMerge(SessionClients.layer)
    ),
    { local: true }
  )

  return { Console, ConsoleNoDeps, Session: SessionComponent, SessionNoDeps }
}
