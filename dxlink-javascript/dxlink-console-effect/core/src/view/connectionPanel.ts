import type { Html } from 'effect/ui/html'
import { Array, Match, Option } from 'effect'

import { DXLinkConnectionState } from '@dxfeed/dxlink-api'

import type { ChannelStatus } from '../channel/plugin'
import type { ConsoleConfig } from '../domain/config'
import { connectionFormErrors, toClientParams } from '../domain/connectionForm'
import { ErrorCenter } from '../kit/errorCenter'
import { TextField } from '../kit/fields'
import { Button, CARD_CLASS, Chip, DIVIDER_CLASS, MUTED_TEXT_CLASS } from '../kit/style'
import { ConsoleMessage, type ConsoleModel, Session } from '../model'

/** Where the console's connection stands, as its panel draws it. */
type ConnectionPhase = 'Idle' | 'Connecting' | 'Connected' | 'Lost'

/**
 * The phase of the console's session. An open session whose client is `NOT_CONNECTED` is lost:
 * the client only gets there after it has given up reconnecting.
 */
export const connectionPhaseOf = (session: Session): ConnectionPhase =>
  Session.match(session, {
    Idle: () => 'Idle' as const,
    Open: ({ connection }) =>
      Match.value(connection.connection).pipe(
        Match.withReturnType<ConnectionPhase>(),
        Match.when(DXLinkConnectionState.NOT_CONNECTED, () => 'Lost'),
        Match.when(DXLinkConnectionState.CONNECTING, () => 'Connecting'),
        Match.when(DXLinkConnectionState.CONNECTED, () => 'Connected'),
        Match.exhaustive
      ),
  })

const statusChip = (phase: ConnectionPhase): ChannelStatus =>
  Match.value(phase).pipe(
    Match.withReturnType<ChannelStatus>(),
    Match.when('Idle', () => ({ label: 'Not connected', tone: 'Neutral' })),
    Match.when('Connecting', () => ({ label: 'Connecting…', tone: 'Warning' })),
    Match.when('Connected', () => ({ label: 'Connected', tone: 'Success' })),
    Match.when('Lost', () => ({ label: 'Connection lost', tone: 'Danger' })),
    Match.exhaustive
  )

/** "Label: value", in the small print of a panel. */
export const InfoLine = <M>(h: Html.H<M>, label: string, value: string) =>
  h.div
    .class(`text-xs leading-snug ${MUTED_TEXT_CLASS}`)
    .children(
      h.span.class('font-semibold text-zinc-900 dark:text-zinc-100').children(label),
      `: ${value}`
    )

/**
 * Connection panel. The URL and keepalive fields are drafts seeded from the configuration
 * profile, which can also pin a field: a pinned field renders read-only rather than hidden,
 * since which endpoint you are talking to is worth seeing even when the deployment fixed it.
 * A keepalive draft that is not a usable number of seconds says so and disables Connect.
 *
 * What is live about an open connection — the versions, Reconnect, the token form — is drawn
 * by the session below this panel.
 */
export const ConnectionPanel = (
  h: Html.H<ConsoleMessage>,
  model: ConsoleModel,
  config: ConsoleConfig
) => {
  const phase = connectionPhaseOf(model.session)
  const maybeDetails =
    model.session._tag === 'Open' ? model.session.connection.maybeDetails : Option.none()
  const isFrozen = phase === 'Connecting' || phase === 'Connected'
  const isUrlPinned = Array.contains(config.locked, 'wsUrl')
  const isKeepalivePinned = Array.contains(config.locked, 'keepalive')
  const errors = connectionFormErrors(model.form)
  const canConnect = Option.isSome(toClientParams(model.form))
  const status = statusChip(phase)
  const keepaliveErrorProps = (maybeError: Option.Option<string>) =>
    Option.match(maybeError, {
      onNone: () => ({}),
      onSome: (helperText) => ({ helperText, invalid: true }),
    })

  return h.section
    .attr('aria-label', 'Connection')
    .class(CARD_CLASS)
    .children(
      h.div.class('flex flex-col gap-4 p-4').children(
        h.div
          .class('flex items-center justify-between gap-2')
          .children(
            h.h2.class('font-bold').children('Connection'),
            Chip(h, status.label, status.tone)
          ),
        TextField(h, {
          id: 'dxlink-ws-url',
          label: 'WebSocket URL',
          value: model.form.url,
          onInput: (value) => ConsoleMessage.UpdatedConnectionField({ field: 'Url', value }),
          disabled: isFrozen || isUrlPinned,
          ...(isUrlPinned ? { helperText: 'Fixed by this deployment.' } : {}),
        }),
        h.div.class('grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4').children(
          TextField(h, {
            id: 'dxlink-keepalive-interval',
            label: 'Keepalive interval, s',
            value: model.form.keepaliveInterval,
            onInput: (value) =>
              ConsoleMessage.UpdatedConnectionField({ field: 'KeepaliveInterval', value }),
            disabled: isFrozen || isKeepalivePinned,
            ...keepaliveErrorProps(errors.keepaliveInterval),
          }),
          TextField(h, {
            id: 'dxlink-keepalive-timeout',
            label: 'Keepalive timeout, s',
            value: model.form.keepaliveTimeout,
            onInput: (value) =>
              ConsoleMessage.UpdatedConnectionField({ field: 'KeepaliveTimeout', value }),
            disabled: isFrozen || isKeepalivePinned,
            ...keepaliveErrorProps(errors.keepaliveTimeout),
          }),
          TextField(h, {
            id: 'dxlink-accept-keepalive',
            label: 'Accept keepalive, s',
            value: model.form.acceptKeepalive,
            onInput: (value) =>
              ConsoleMessage.UpdatedConnectionField({ field: 'AcceptKeepalive', value }),
            disabled: isFrozen || isKeepalivePinned,
            ...keepaliveErrorProps(errors.acceptKeepalive),
          }),
          TextField(h, {
            id: 'dxlink-server-keepalive',
            label: 'Server keepalive, s',
            value: Option.match(
              Option.flatMap(maybeDetails, (details) => details.maybeServerKeepaliveTimeout),
              { onNone: () => '', onSome: globalThis.String }
            ),
            disabled: true,
          })
        )
      ),
      h.div
        .class(`flex flex-wrap items-center gap-x-4 gap-y-3 border-t p-4 ${DIVIDER_CLASS}`)
        .children(
          h.div
            .class('min-w-[200px] grow')
            .children(
              phase === 'Lost' &&
                h.p
                  .attr('role', 'status')
                  .class('text-sm text-red-700 dark:text-red-400')
                  .children(
                    'The connection is closed and the client has stopped reconnecting; the connection errors say why. Connect starts a new session, which closes the channels below.'
                  )
            ),
          h.div.class('flex items-center gap-2').children(
            ErrorCenter(h, {
              errors: model.errorLog.errors,
              open: model.isErrorListOpen,
              onRequestedOpen: ConsoleMessage.RequestedOpenConnectionErrors(),
              onRequestedClose: ConsoleMessage.RequestedCloseConnectionErrors(),
              onClear: ConsoleMessage.ClickedClearConnectionErrors(),
              scope: 'Connection',
              size: 'Medium',
            }),
            phase !== 'Connected' &&
              Button(h, {
                label: phase === 'Connecting' ? 'Connecting…' : 'Connect',
                onClick: ConsoleMessage.ClickedConnect(),
                variant: 'Primary',
                disabled: phase === 'Connecting' || !canConnect,
              }),
            Button(h, {
              label: 'Disconnect',
              onClick: ConsoleMessage.ClickedDisconnect(),
              disabled: model.session._tag === 'Idle',
            })
          )
        )
    )
}
