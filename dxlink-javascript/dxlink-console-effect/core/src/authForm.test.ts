import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Story } from 'effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Redacted } from 'effect'

import { AuthFormEvents, AuthFormMessage, AuthFormNoDeps, SetAuthToken } from './authForm'

const props = { isAuthorizing: false }

describe('AuthForm', () => {
  it.effect('an empty token is not submitted', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(AuthFormNoDeps, props)
      s.send(AuthFormMessage.UpdatedToken({ value: Redacted.make('   ') }))
        .send(AuthFormMessage.SubmittedToken())
        .expectNone()
    })
  )

  it.effect('a token is trimmed, sent, and the draft cleared once the client takes it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(AuthFormNoDeps, props)
      s.send(AuthFormMessage.UpdatedToken({ value: Redacted.make(' secret ') }))
        .send(AuthFormMessage.SubmittedToken())
        .expectExact(SetAuthToken)
      const args = s.pending[0]?.command.args
      assert.isTrue(
        typeof args === 'object' &&
          args !== null &&
          'token' in args &&
          Redacted.isRedacted(args.token) &&
          Redacted.value(args.token) === 'secret'
      )
      s.resolve(SetAuthToken, AuthFormMessage.SucceededSetAuthToken())
      assert.strictEqual(Redacted.value(s.model.token), '')
    })
  )

  it.effect('a token the client refuses goes to the connection log', () =>
    Effect.gen(function* () {
      const error = { type: 'CONSOLE', message: 'token rejected', time: '10:00:00' }
      const s = yield* Story.make(AuthFormNoDeps, props)
      s.send(AuthFormMessage.UpdatedToken({ value: Redacted.make('secret') }))
        .send(AuthFormMessage.SubmittedToken())
        .resolve(SetAuthToken, AuthFormMessage.FailedSetAuthToken({ error }))
        .emitted(AuthFormEvents.ReportedError({ error }))
    })
  )

  it.effect(
    'the form enables Authorize once a token is typed, and is disabled while authorizing',
    () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AuthFormNoDeps, props)
        s.expect(HtmlLocator.role('heading', { name: 'Authorization' }))
          .toExist()
          .expect(HtmlLocator.role('button', { name: 'Authorize' }))
          .toBeDisabled()
          .type(HtmlLocator.label('Token'), 'secret')
          .expect(HtmlLocator.role('button', { name: 'Authorize' }))
          .toBeDisabled(false)
        const authorizing = yield* HtmlScene.make(AuthFormNoDeps, { isAuthorizing: true })
        authorizing
          .expect(HtmlLocator.role('button', { name: 'Authorizing…' }))
          .toBeDisabled()
          .expect(HtmlLocator.label('Token'))
          .toBeDisabled()
      })
  )
})
