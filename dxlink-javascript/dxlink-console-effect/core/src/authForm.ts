import { Command, Component, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Effect, Redacted, Schema, String } from 'effect'

import { ClientCallError, DxLinkClient } from './client'
import { ReportedError, reportError } from './domain/error'
import { TextField } from './kit/fields'
import { Button } from './kit/style'

const Secret = Schema.Redacted(Schema.String)

export const AuthFormMessage = UiSchema.TaggedEnum({
  UpdatedToken: { value: Secret },
  SubmittedToken: {},
  SucceededSetAuthToken: {},
  FailedSetAuthToken: { error: ReportedError },
})
export type AuthFormMessage = typeof AuthFormMessage.Type

/** A token the client refused to take, for the connection's error log. */
export const AuthFormEvents = UiSchema.TaggedEnum({
  ReportedError: { error: ReportedError },
})
export type AuthFormEvents = typeof AuthFormEvents.Type

/** Hand the client of the session the token to authorize with. */
export class SetAuthToken extends Command.Service<SetAuthToken>()('console/SetAuthToken', {
  args: { token: Secret },
  success: AuthFormMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* DxLinkClient

      return ({ token }) =>
        Effect.try({
          try: () => {
            client.setAuthToken(Redacted.value(token))
          },
          catch: (cause) => new ClientCallError({ cause }),
        }).pipe(
          Effect.as(AuthFormMessage.SucceededSetAuthToken()),
          Effect.catch((error) =>
            Effect.map(reportError({ type: 'CONSOLE', message: error.reason }), (reported) =>
              AuthFormMessage.FailedSetAuthToken({ error: reported })
            )
          )
        )
    })
  )
}

/**
 * - `isAuthorizing`: the client has sent a token and waits for the server's answer, which
 *   disables the form.
 */
export const AuthFormProps = Schema.Struct({ isAuthorizing: Schema.Boolean })
export type AuthFormProps = typeof AuthFormProps.Type

/**
 * The token form a session shows while its server challenges the client.
 *
 * A leaf of its own, because a `Redacted` in a component's state keeps that state out of
 * history: only this form gives that up. The token is `Redacted` in the Model, in its messages
 * and in the Command that sends it, so the DevTools record a placeholder. The draft is cleared
 * once the client has taken the token, so the form does not hold it any longer than needed.
 */
export const AuthFormNoDeps = Html.component({
  name: 'AuthForm',
  props: AuthFormProps,
  model: Schema.Struct({ token: Secret }),
  message: AuthFormMessage,
  events: AuthFormEvents,
}).make({
  init: () => ({ token: Redacted.make('') }),
  update: {
    UpdatedToken: ($, { value }) => $.evolve({ token: value }),
    SubmittedToken: ($) => {
      const token = Redacted.value($.model.token).trim()

      return String.isEmpty(token) || $.props.isAuthorizing
        ? $.model
        : $.run(SetAuthToken.make({ token: Redacted.make(token) }))
    },
    SucceededSetAuthToken: ($) => $.evolve({ token: Redacted.make('') }),
    FailedSetAuthToken: ($, { error }) => $.emit(AuthFormEvents.ReportedError({ error })),
  },
  view: (h, model) => {
    const token = Redacted.value(model.token)
    const isAuthorizing = h.props.isAuthorizing

    return h.section.attr('aria-label', 'Authorization').children(
      h.form
        .class('flex flex-col gap-4 p-4')
        .on('submit', AuthFormMessage.SubmittedToken())
        .children(
          h.h2.class('font-bold').children('Authorization'),
          h.div.class('flex flex-col gap-4 sm:flex-row sm:items-start').children(
            h.div.class('grow').children(
              TextField(h, {
                id: h.id('token'),
                label: 'Token',
                type: 'password',
                value: token,
                onInput: (value) => AuthFormMessage.UpdatedToken({ value: Redacted.make(value) }),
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
  },
})

export const AuthForm = AuthFormNoDeps.pipe(Component.provide(SetAuthToken.layer))
