import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { Dialog, Popover, PopoverEvents } from 'effect/ui/kit'
import { describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { DXLinkConnectionState } from '@dxfeed/dxlink-api'

import { initialConsoleModel, makeConsole } from './console'
import { builtinConsoleConfig } from './domain/config'
import type { ErrorLog } from './domain/error'
import { EchoRequest, echoPlugin } from './echoPlugin.fixture'
import { type ConsoleModel, Session } from './model'
import { ChannelRequestEvents } from './channel/plugin'

const { Console } = makeConsole([echoPlugin])

const config = builtinConsoleConfig()
const props = { config }

const idleModel = initialConsoleModel(config)

const openSession = (connection: DXLinkConnectionState, isAuthorized: boolean): Session =>
  Session.Open({
    sessionId: 1,
    params: {
      url: 'wss://example.test',
      keepaliveInterval: 30,
      keepaliveTimeout: 60,
      acceptKeepaliveTimeout: 60,
    },
    connection: {
      connection,
      maybeDetails:
        connection === DXLinkConnectionState.NOT_CONNECTED
          ? Option.none()
          : Option.some({
              clientVersion: 'DXF-JS/test',
              maybeServerVersion: Option.some('1.0-test'),
              maybeServerKeepaliveTimeout: Option.some(45),
            }),
      isAuthorized,
    },
  })

const authorizedModel: ConsoleModel = {
  ...idleModel,
  lastSessionId: 1,
  session: openSession(DXLinkConnectionState.CONNECTED, true),
}

const twoErrors: ErrorLog = {
  errors: [
    { id: 2, type: 'BAD_ACTION', message: 'second failure', time: '10:00:02' },
    { id: 1, type: 'TIMEOUT', message: 'first failure', time: '10:00:01' },
  ],
  nextId: 3,
}

const errorsButton = HtmlLocator.role('button', { name: '2 errors' })

describe('error list', () => {
  it.effect('the connection errors open under their button and are cleared from there', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.given({ ...authorizedModel, errorLog: twoErrors })
        .expect(errorsButton)
        .toHaveAttribute('aria-expanded', 'false')
        .expect(Locator.text('Connection errors'))
        .toBeAbsent()
        .childEmit(
          Popover,
          PopoverEvents.RequestedOpen({ triggerId: null, reason: 'trigger-press' })
        )
        .expect(errorsButton)
        .toHaveAttribute('aria-expanded', 'true')
        .expect(Locator.text('Connection errors'))
        .toExist()
        .expect(Locator.text('TIMEOUT'))
        .toExist()
        .expect(Locator.text('first failure'))
        .toExist()
        .expect(Locator.text('second failure'))
        .toExist()
        .click(HtmlLocator.role('button', { name: 'Clear' }))
        .expect(Locator.text('Connection errors'))
        .toBeAbsent()
        .expect(errorsButton)
        .toBeAbsent()
    })
  )

  it.effect('the connection error list closes when its popover asks to', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.given({ ...authorizedModel, errorLog: twoErrors, isErrorListOpen: true })
        .expect(Locator.text('Connection errors'))
        .toExist()
        .childEmit(Popover, PopoverEvents.RequestedClose({ reason: 'trigger-press' }))
        .expect(Locator.text('Connection errors'))
        .toBeAbsent()
        .expect(errorsButton)
        .toHaveAttribute('aria-expanded', 'false')
    })
  )
})

describe('connection panel', () => {
  it.effect('an idle console offers Connect and nothing below the panel', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.expect(Locator.text('Not connected'))
        .toExist()
        .expect(HtmlLocator.role('button', { name: 'Connect' }))
        .toBeDisabled(false)
        .expect(HtmlLocator.role('button', { name: 'Disconnect' }))
        .toBeDisabled()
        .expect(HtmlLocator.role('heading', { name: 'Channels' }))
        .toBeAbsent()
        .expect(HtmlLocator.role('heading', { name: 'Authorization' }))
        .toBeAbsent()
    })
  )

  it.effect('a pinned URL is shown but cannot be edited', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, {
        config: { ...config, wsUrl: 'wss://pinned.test', locked: ['wsUrl'] },
      })
      s.expect(HtmlLocator.label('WebSocket URL'))
        .toBeDisabled()
        .expect(HtmlLocator.label('WebSocket URL'))
        .toHaveValue('wss://pinned.test')
        .expect(Locator.text('Fixed by this deployment.'))
        .toExist()
    })
  )

  it.effect('a connected console freezes the form and leaves Reconnect to the session', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.given(authorizedModel)
        .expect(Locator.text('Connected'))
        .toExist()
        .expect(HtmlLocator.label('Server keepalive, s'))
        .toHaveValue('45')
        .expect(HtmlLocator.role('button', { name: 'Connect' }))
        .toBeAbsent()
        .expect(HtmlLocator.role('button', { name: 'Disconnect' }))
        .toBeDisabled(false)
        .expect(HtmlLocator.label('WebSocket URL'))
        .toBeDisabled()
    })
  )

  it.effect('a session whose client gave up says the connection is lost', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.given({
        ...authorizedModel,
        session: openSession(DXLinkConnectionState.NOT_CONNECTED, false),
      })
        .expect(Locator.text('Connection lost'))
        .toExist()
        .expect(HtmlLocator.role('status'))
        .toHaveText(/stopped reconnecting/)
        .expect(HtmlLocator.role('button', { name: 'Connect' }))
        .toBeDisabled(false)
        .expect(HtmlLocator.label('WebSocket URL'))
        .toBeDisabled(false)
    })
  )

  it.effect('a keepalive that is not a usable number of seconds says so and disables Connect', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.type(HtmlLocator.label('Keepalive interval, s'), '0')
        .expect(Locator.text('Enter a number of seconds from 1 to 2147483.'))
        .toExist()
        .expect(HtmlLocator.role('button', { name: 'Connect' }))
        .toBeDisabled()
        .type(HtmlLocator.label('Keepalive interval, s'), '')
        .expect(Locator.text('Enter a number of seconds.'))
        .toExist()
        .type(HtmlLocator.label('Keepalive interval, s'), '30')
        .expect(Locator.text('Enter a number of seconds.'))
        .toBeAbsent()
        .expect(HtmlLocator.role('button', { name: 'Connect' }))
        .toBeDisabled(false)
    })
  )

  it.effect('typing in a keepalive field keeps its digits', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.type(HtmlLocator.label('Keepalive interval, s'), '1a5')
        .expect(HtmlLocator.label('Keepalive interval, s'))
        .toHaveValue('15')
    })
  )
})

describe('channels area', () => {
  it.effect('an authorized console offers every registered service', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.given(authorizedModel)
        .expect(HtmlLocator.role('button', { name: 'Echo' }))
        .toExist()
        .expect(Locator.text('No channels open. Use the buttons above to open an Echo channel.'))
        .toExist()
    })
  )

  it.effect('adding a channel waits while the client is not authorized', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.given({ ...authorizedModel, session: openSession(DXLinkConnectionState.CONNECTING, false) })
        .expect(HtmlLocator.role('button', { name: 'Echo' }))
        .toBeDisabled()
    })
  )

  it.effect('a deployment that offers no services says so', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, {
        config: { ...config, maybeChannelKinds: Option.some([]) },
      })
      s.given(authorizedModel)
        .expect(HtmlLocator.role('button', { name: 'Echo' }))
        .toBeAbsent()
        .expect(Locator.text('This console is configured with no channel services.'))
        .toExist()
    })
  )

  it.effect('an add-button opens the request dialog with the plugin form, kept alive', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.given(authorizedModel)
        .click(HtmlLocator.role('button', { name: 'Echo' }))
        .expect(HtmlLocator.role('heading', { name: 'New Echo channel' }))
        .toExist()
        .childEmit(
          EchoRequest,
          'echo',
          ChannelRequestEvents.RequestedOpen({ config: { text: 'hello' } })
        )
        .expect(HtmlLocator.role('heading', { name: 'New Echo channel' }))
        .toBeAbsent()
    })
  )

  it.effect('the request dialog closes when the dialog asks to', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Console, props)
      s.given(authorizedModel)
        .click(HtmlLocator.role('button', { name: 'Echo' }))
        .childEmit(Dialog, { _tag: 'RequestedClose', reason: 'escape-key' })
        .expect(HtmlLocator.role('heading', { name: 'New Echo channel' }))
        .toBeAbsent()
    })
  )
})
