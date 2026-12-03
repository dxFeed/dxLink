import { Command, Component, UiStruct } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Dialog } from 'effect/ui/kit'
import { Array, Effect, Option, Record, Schema } from 'effect'

import type { ChannelPlugin, ChannelRequestComponent } from './channel/plugin'
import type { ConsoleConfig } from './domain/config'
import { toClientParams } from './domain/connectionForm'
import { clearErrors, emptyErrorLog, prependError, reportError } from './domain/error'
import { CARD_CLASS } from './kit/style'
import {
  type ConnectionField,
  type ConnectionForm,
  ConsoleMessage,
  ConsoleModel,
  ConsoleProps,
  Session,
  connectingSummary,
} from './model'
import { describeFailure, makeSession } from './session'
import { ChannelsToolbar, NoChannels } from './view/channelsArea'
import { ConnectionPanel } from './view/connectionPanel'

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

/**
 * Whether an event comes from the session the console has open. A session that has just been
 * replaced or dropped can still report on its way out, and none of that is the open one's.
 */
const isCurrentSession = (session: Session, sessionId: number): boolean =>
  session._tag === 'Open' && session.sessionId === sessionId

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
 * `BrowserHost.mount(Console, { config }, element)`. `Console` requires nothing: every
 * `Session` provides its client and its Commands, and every plugin its own Layers.
 */
export const makeConsole = (plugins: ReadonlyArray<ChannelPlugin>) => {
  const { Session: SessionComponent, SessionNoDeps } = makeSession(plugins)
  const findPlugin = (kind: string) => Array.findFirst(plugins, (plugin) => plugin.kind === kind)

  const ConsoleDef = Html.component({
    name: 'Console',
    props: ConsoleProps,
    model: ConsoleModel,
    message: ConsoleMessage,
    children: ($) =>
      Record.fromIterableWith(
        Array.filter(plugins, (plugin) => isOffered($.props.config, plugin.kind)),
        (plugin) => [
          plugin.kind,
          Component.child<ChannelRequestComponent, ConsoleMessage>(plugin.Request, {
            key: plugin.kind,
            onEmit: {
              RequestedOpen: ({ config }) =>
                ConsoleMessage.RequestedOpenChannel({ kind: plugin.kind, config }),
              RequestedCancel: () => ConsoleMessage.RequestedCancelChannelRequest(),
            },
          }),
        ]
      ),
  })

  const closeRequestDialog = ConsoleDef.update(($) => $.evolve({ isRequestDialogOpen: false }))

  const logError = ConsoleDef.update('CompletedStampError', ($, { error }) =>
    $.evolve({ errorLog: (errorLog) => prependError(errorLog, error) })
  )

  const sessionView = ConsoleDef.fragment((h, model: ConsoleModel) => {
    const offered = Array.filter(plugins, (plugin) => isOffered(h.props.config, plugin.kind))

    return Session.match(model.session, {
      Idle: () => null,
      // NOTE: every event names the session it came from, so the console can ignore one from
      // a session it no longer has open.
      Open: ({ sessionId, params, connection }) =>
        SessionComponent(h, {
          key: globalThis.String(sessionId),
          props: { sessionId, params, cards: model.cards },
          onEmit: {
            ChangedConnection: ({ connection }) =>
              ConsoleMessage.ChangedSessionConnection({ sessionId, connection }),
            ReportedError: ({ error }) => ConsoleMessage.ReportedSessionError({ sessionId, error }),
            FailedOpen: ({ reason }) => ConsoleMessage.FailedOpenSession({ sessionId, reason }),
            FailedChannel: ({ channelId, reason }) =>
              ConsoleMessage.FailedSessionChannel({ sessionId, channelId, reason }),
          },
          onFailure: (failure) =>
            ConsoleMessage.FailedSession({ sessionId, reason: describeFailure(failure) }),
          slots: {
            toolbar: ChannelsToolbar(h, offered, connection.isAuthorized),
            empty: NoChannels(h, offered),
          },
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
          dialog.portal(h.div)?.children(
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
                    Option.match(maybePlugin, {
                      onNone: () => null,
                      onSome: (plugin) => h.children[plugin.kind]?.() ?? null,
                    })
                  )
              )
          )
        ),
    })
  })

  const Console = ConsoleDef.make({
    init: ($) => initialConsoleModel($.props.config),
    update: {
      UpdatedConnectionField: ($, { field, value }) =>
        $.evolve({ form: (form) => updateForm(form, field, value) }),

      // NOTE: a session takes its cards with it. Dropping them, and keying the session by a
      // new id, is also what releases the old client and every live channel.
      ClickedConnect: ($) =>
        Option.match(toClientParams($.model.form), {
          onNone: () => $.model,
          onSome: (params) => {
            const sessionId = $.model.lastSessionId + 1

            return $.evolve({
              session: Session.Open({ sessionId, params, connection: connectingSummary() }),
              lastSessionId: sessionId,
              errorLog: emptyErrorLog(),
              isErrorListOpen: false,
              cards: [],
            })
          },
        }),

      ClickedDisconnect: ($) => $.evolve({ session: Session.Idle(), cards: [] }),

      ChangedSessionConnection: ($, { sessionId, connection }) =>
        Session.match($.model.session, {
          Idle: () => $.model,
          Open: (open) =>
            open.sessionId === sessionId
              ? $.evolve({ session: Session.Open({ ...open, connection }) })
              : $.model,
        }),

      ReportedSessionError: ($, { sessionId, error }) =>
        isCurrentSession($.model.session, sessionId)
          ? $.evolve({ errorLog: (errorLog) => prependError(errorLog, error) })
          : $.model,

      FailedOpenSession: ($, { sessionId, reason }) =>
        isCurrentSession($.model.session, sessionId)
          ? $.evolve({ session: Session.Idle(), cards: [] }).run(
              StampError.make({ type: 'CONNECT_FAILED', message: reason })
            )
          : $.model,

      FailedSessionChannel: ($, { sessionId, channelId, reason }) =>
        isCurrentSession($.model.session, sessionId)
          ? $.run(
              StampError.make({
                type: 'CHANNEL_FAILED',
                message: `Channel ${channelId}: ${reason}`,
              })
            )
          : $.model,

      FailedSession: ($, { sessionId, reason }) =>
        isCurrentSession($.model.session, sessionId)
          ? $.evolve({ session: Session.Idle(), cards: [] }).run(
              StampError.make({ type: 'CONSOLE', message: `The session failed: ${reason}` })
            )
          : $.model,

      CompletedStampError: logError,

      RequestedOpenConnectionErrors: ($) => $.evolve({ isErrorListOpen: true }),

      RequestedCloseConnectionErrors: ($) => $.evolve({ isErrorListOpen: false }),

      ClickedClearConnectionErrors: ($) =>
        $.evolve({ errorLog: clearErrors, isErrorListOpen: false }),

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
    view: (h, model) =>
      h.div
        .class('flex flex-col gap-6 text-zinc-900 dark:text-zinc-100')
        .children(
          ConnectionPanel(h, model, h.props.config),
          sessionView(h, model),
          requestDialog(h, model)
        ),
  })

  return { Console, Session: SessionComponent, SessionNoDeps }
}
