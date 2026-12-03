import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { Option } from 'effect'

import { Button, CARD_CLASS, DIVIDER_CLASS } from '../kit/style'
import type { ConnectionDetails } from '../model'
import { InfoLine } from './connectionPanel'

/**
 * The live part of the connection, drawn by the session while its client is connected: the
 * versions, Reconnect, and the token form while the server challenges the client.
 */
export const SessionPanel = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: Readonly<{
    maybeDetails: Option.Option<ConnectionDetails>
    onReconnect: M
    /** Whether the server challenges the client, which shows `authForm` under the versions. */
    isChallenged: boolean
    /** The token form. */
    authForm: C
  }>
) =>
  h.section
    .attr('aria-label', 'Session')
    .class(CARD_CLASS)
    .children(
      h.div.class('flex flex-wrap items-center gap-x-4 gap-y-3 p-4').children(
        h.div.class('min-w-[200px] grow').children(
          InfoLine(
            h,
            'Client version',
            Option.match(options.maybeDetails, {
              onNone: () => '—',
              onSome: (details) => details.clientVersion,
            })
          ),
          InfoLine(
            h,
            'Server version',
            Option.getOrElse(
              Option.flatMap(options.maybeDetails, (details) => details.maybeServerVersion),
              () => '—'
            )
          )
        ),
        Button(h, { label: 'Reconnect', onClick: options.onReconnect, variant: 'Primary' })
      ),
      options.isChallenged && h.div.class(`border-t ${DIVIDER_CLASS}`).children(options.authForm)
    )
