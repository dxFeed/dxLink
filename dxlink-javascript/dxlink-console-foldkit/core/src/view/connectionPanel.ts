import type { Html } from '@effect/ui/html'
import { Array, Match, Option } from 'effect'

import { DXLinkConnectionState } from '@dxfeed/dxlink-api'

import type { ChannelStatus } from '../channel/plugin'
import type { ConsoleConfig } from '../domain/config'
import { ErrorCenter } from '../kit/errorCenter'
import { TextField } from '../kit/fields'
import { Button, CARD_CLASS, Chip, DIVIDER_CLASS, MUTED_TEXT_CLASS } from '../kit/style'
import { type ClientStatus, ConsoleMessage, type ConsoleModel, Session } from '../model'

/** The connection as the panel shows it: no session reads the same as a closed socket. */
const connectionOf = (session: Session): DXLinkConnectionState =>
  Session.match(session, {
    Idle: () => DXLinkConnectionState.NOT_CONNECTED,
    Opening: () => DXLinkConnectionState.CONNECTING,
    Open: ({ status }) => status.connection,
  })

const maybeStatusOf = (session: Session): Option.Option<ClientStatus> =>
  session._tag === 'Open' ? Option.some(session.status) : Option.none()

const statusChip = (connection: DXLinkConnectionState): ChannelStatus =>
  Match.value(connection).pipe(
    Match.withReturnType<ChannelStatus>(),
    Match.when(DXLinkConnectionState.NOT_CONNECTED, () => ({
      label: 'Not connected',
      tone: 'Neutral',
    })),
    Match.when(DXLinkConnectionState.CONNECTING, () => ({
      label: 'Connecting…',
      tone: 'Warning',
    })),
    Match.when(DXLinkConnectionState.CONNECTED, () => ({
      label: 'Connected',
      tone: 'Success',
    })),
    Match.exhaustive
  )

const infoLine = (h: Html.H<ConsoleMessage>, label: string, value: string) =>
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
 */
export const ConnectionPanel = (
  h: Html.H<ConsoleMessage>,
  model: ConsoleModel,
  config: ConsoleConfig
) => {
  const connection = connectionOf(model.session)
  const maybeDetails = Option.flatMap(maybeStatusOf(model.session), (status) => status.maybeDetails)
  const isConnected = connection === DXLinkConnectionState.CONNECTED
  const isConnecting = connection === DXLinkConnectionState.CONNECTING
  const isFrozen = isConnected || isConnecting
  const isUrlPinned = Array.contains(config.locked, 'wsUrl')
  const isKeepalivePinned = Array.contains(config.locked, 'keepalive')
  const status = statusChip(connection)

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
          }),
          TextField(h, {
            id: 'dxlink-keepalive-timeout',
            label: 'Keepalive timeout, s',
            value: model.form.keepaliveTimeout,
            onInput: (value) =>
              ConsoleMessage.UpdatedConnectionField({ field: 'KeepaliveTimeout', value }),
            disabled: isFrozen || isKeepalivePinned,
          }),
          TextField(h, {
            id: 'dxlink-accept-keepalive',
            label: 'Accept keepalive, s',
            value: model.form.acceptKeepalive,
            onInput: (value) =>
              ConsoleMessage.UpdatedConnectionField({ field: 'AcceptKeepalive', value }),
            disabled: isFrozen || isKeepalivePinned,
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
          h.div.class('min-w-[200px] grow').children(
            isConnected
              ? [
                  infoLine(
                    h,
                    'Client version',
                    Option.match(maybeDetails, {
                      onNone: () => '—',
                      onSome: (details) => details.clientVersion,
                    })
                  ),
                  infoLine(
                    h,
                    'Server version',
                    Option.getOrElse(
                      Option.flatMap(maybeDetails, (details) => details.maybeServerVersion),
                      () => '—'
                    )
                  ),
                ]
              : null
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
            Button(h, {
              label: Match.value(connection).pipe(
                Match.when(DXLinkConnectionState.NOT_CONNECTED, () => 'Connect'),
                Match.when(DXLinkConnectionState.CONNECTING, () => 'Connecting…'),
                Match.when(DXLinkConnectionState.CONNECTED, () => 'Reconnect'),
                Match.exhaustive
              ),
              onClick: isConnected
                ? ConsoleMessage.ClickedReconnect()
                : ConsoleMessage.ClickedConnect(),
              variant: 'Primary',
              disabled: isConnecting,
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
