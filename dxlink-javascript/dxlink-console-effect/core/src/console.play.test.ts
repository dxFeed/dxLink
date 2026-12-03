import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'

import { DxLinkClientFactory } from './client'
import { RECONNECT_TASK, makeFakeClients } from './client.fixture'
import { makeConsole } from './console'
import { builtinConsoleConfig } from './domain/config'
import { echoPlugin } from './echoPlugin.fixture'

const { Console } = makeConsole([echoPlugin])

const config = { ...builtinConsoleConfig(), wsUrl: 'wss://example.test' }

const button = (name: string) => HtmlLocator.role('button', { name })
const heading = (name: string) => HtmlLocator.role('heading', { name })

/** Run a Play against fake servers the test plays, under the test host. */
const withFakeClients = <A, E, R>(
  body: (fake: ReturnType<typeof makeFakeClients>) => Effect.Effect<A, E, R>
) => {
  const fake = makeFakeClients()

  return body(fake).pipe(
    Effect.provide(
      Layer.succeed(DxLinkClientFactory, fake.factory).pipe(Layer.provideMerge(TestHost.layer()))
    )
  )
}

describe('Console as a Play', () => {
  it.effect('an invalid URL shows one error with its reason', () =>
    withFakeClients(() =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Console, { config })
        yield* play.expect(button('Disconnect')).toBeDisabled()
        yield* play.type(HtmlLocator.label('WebSocket URL'), 'not a url')
        yield* play.click(button('Connect'))
        yield* play.expect(Locator.text('Connection lost')).toExist()
        yield* play.expect(button('1 error')).toExist()
        yield* play.click(button('1 error'))
        yield* play.expect(Locator.text('CONNECT_FAILED')).toExist()
        yield* play.expect(Locator.text('Unable to connect: Invalid URL: not a url')).toExist()
        yield* play.expect(button('Connect')).toBeDisabled(false)
        yield* play.click(button('Disconnect'))
        yield* play.expect(button('Disconnect')).toBeDisabled()
        yield* play.expect(Locator.text('Not connected')).toExist()
      })
    )
  )

  it.effect('connect, a token challenge, authorize, reconnect, and a rejected cached token', () =>
    withFakeClients((fake) =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Console, { config })
        yield* play.click(button('Connect'))
        yield* play.expect(Locator.text('Connecting…')).toExist()

        // The server needs a token. Before it says so, there is no form to flash.
        yield* Effect.sync(() => {
          fake.server().open()
          fake
            .server()
            .send({ type: 'SETUP', channel: 0, version: '1.0-test', keepaliveTimeout: 60 })
        })
        yield* play.expect(Locator.text('Connected')).toExist()
        yield* play.expect(heading('Authorization')).toBeAbsent()
        yield* Effect.sync(() => {
          fake.server().send({ type: 'AUTH_STATE', channel: 0, state: 'UNAUTHORIZED' })
        })
        yield* play.expect(heading('Authorization')).toExist()
        yield* play.expect(heading('Channels')).toBeAbsent()

        yield* play.type(HtmlLocator.label('Token'), ' secret ')
        yield* play.click(button('Authorize'))
        yield* play.expect(button('Authorizing…')).toBeDisabled()
        assert.deepStrictEqual(fake.server().tokens(), ['secret'])
        yield* play.expect(HtmlLocator.label('Token')).toHaveValue('')

        yield* Effect.sync(() => {
          fake.server().send({ type: 'AUTH_STATE', channel: 0, state: 'AUTHORIZED' })
        })
        yield* play.expect(heading('Channels')).toExist()
        yield* play.expect(heading('Authorization')).toBeAbsent()
        yield* play.expect(button('Echo')).toBeDisabled(false)

        // An open channel whose Model has moved on from its config.
        yield* play.click(button('Echo'))
        yield* play.type(HtmlLocator.label('Text'), 'hi')
        yield* play.click(button('Open channel'))
        yield* play.click(button('Shout'))
        yield* play.expect(Locator.text('echo: HI')).toExist()

        // Reconnect keeps the session, its client, the channels area and every channel
        // instance: the card keeps its Model rather than starting again from its config.
        yield* play.click(button('Reconnect'))
        yield* play.expect(Locator.text('Connecting…')).toExist()
        yield* play.expect(heading('Channels')).toExist()
        yield* play.expect(Locator.text('echo: HI')).toExist()
        yield* play.expect(button('Echo')).toBeDisabled()
        assert.strictEqual(fake.clients.length, 1)

        // The client sends its cached token, which the server now rejects, and closes.
        yield* Effect.sync(() => {
          fake.scheduler.run(RECONNECT_TASK)
          fake.server().open()
          fake
            .server()
            .send({ type: 'SETUP', channel: 0, version: '1.0-test', keepaliveTimeout: 60 })
          fake.server().send({ type: 'AUTH_STATE', channel: 0, state: 'UNAUTHORIZED' })
          fake.server().send({ type: 'AUTH_STATE', channel: 0, state: 'UNAUTHORIZED' })
        })
        yield* play.expect(heading('Authorization')).toBeAbsent()
        assert.deepStrictEqual(fake.server().tokens(), ['secret', 'secret'])
        yield* Effect.sync(() => {
          fake.server().close('', false, 1000)
        })
        yield* play.expect(Locator.text('Connection lost')).toExist()
        yield* play.expect(button('1 error')).toExist()
        yield* play.click(button('1 error'))
        yield* play
          .expect(Locator.text('Authorization refused by the server', { exact: false }))
          .toExist()
        yield* play.expect(button('Connect')).toBeDisabled(false)
      })
    )
  )
})
