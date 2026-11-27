import type { Html } from '@effect/ui/html'
import { Redacted, String } from 'effect'

import { TextField } from '../kit/fields'
import { Button, CARD_CLASS } from '../kit/style'
import { ConsoleMessage } from '../model'

/**
 * Authorization panel, shown while the server reports UNAUTHORIZED or AUTHORIZING. Once the
 * client is authorized the page shows the channels area in its place.
 */
export const AuthPanel = (
  h: Html.H<ConsoleMessage>,
  authToken: Redacted.Redacted<string>,
  isAuthorizing: boolean
) => {
  const token = Redacted.value(authToken)

  return h.section
    .attr('aria-label', 'Authorization')
    .class(CARD_CLASS)
    .children(
      h.form
        .class('flex flex-col gap-4 p-4')
        .on('submit', ConsoleMessage.SubmittedAuthToken())
        .children(
          h.h2.class('font-bold').children('Authorization'),
          h.div.class('flex flex-col gap-4 sm:flex-row sm:items-start').children(
            h.div.class('grow').children(
              TextField(h, {
                id: 'dxlink-auth-token',
                label: 'Token',
                type: 'password',
                value: token,
                onInput: (value) =>
                  ConsoleMessage.UpdatedAuthToken({ value: Redacted.make(value) }),
                disabled: isAuthorizing,
                placeholder: 'Bearer token',
                helperText: 'This server requires authorization before opening channels.',
              })
            ),
            h.div.class('sm:pt-5').children(
              Button(h, {
                label: isAuthorizing ? 'Authorizing…' : 'Authorize',
                type: 'submit',
                variant: 'Primary',
                disabled: isAuthorizing || String.isEmpty(token.trim()),
              })
            )
          )
        )
    )
}
