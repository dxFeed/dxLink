import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import { Locator } from '@effect/ui/testing'
import { Dialog, Popover, PopoverEvents } from '@effect/ui-kit'
import { describe, it } from '@effect/vitest'
import { Effect, Option, Redacted } from 'effect'

import { DXLinkAuthState, DXLinkConnectionState } from '@dxfeed/dxlink-api'

import { initialConsoleModel, makeConsole } from './console'
import { builtinConsoleConfig } from './domain/config'
import type { ErrorLog } from './domain/error'
import { EchoRequest, echoPlugin } from './echoPlugin.fixture'
import { type ConsoleModel, Session } from './model'
import { ChannelRequestEvents } from './channel/plugin'

const { ConsoleNoDeps } = makeConsole([echoPlugin])

const config = builtinConsoleConfig()
const props = { config }

const idleModel = initialConsoleModel(config)

const openSession = (auth: DXLinkAuthState, hasAuthorized: boolean): Session =>
  Session.Open({
    sessionId: 1,
    params: {
      url: 'wss://example.test',
      keepaliveInterval: 30,
      keepaliveTimeout: 60,
      acceptKeepaliveTimeout: 60,
    },
    status: {
      connection: DXLinkConnectionState.CONNECTED,
      maybeAuth: Option.some(auth),
      maybeDetails: Option.some({
        clientVersion: 'DXF-JS/test',
        maybeServerVersion: Option.some('1.0-test'),
        maybeServerKeepaliveTimeout: Option.some(60),
      }),
    },
    hasAuthorized,
  })

const authorizedModel: ConsoleModel = {
  ...idleModel,
  lastSessionId: 1,
  session: openSession(DXLinkAuthState.AUTHORIZED, true),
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
      const s = yield* HtmlScene.make(ConsoleNoDeps, props)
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
      const s = yield* HtmlScene.make(ConsoleNoDeps, props)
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
      const s = yield* HtmlScene.make(ConsoleNoDeps, props)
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
      const s = yield* HtmlScene.make(ConsoleNoDeps, {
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

  it.effect('a connected console shows the versions and offers Reconnect', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ConsoleNoDeps, props)
      s.given(authorizedModel)
        .expect(Locator.text('Connected'))
        .toExist()
        .expect(Locator.text(': DXF-JS/test'))
        .toExist()
        .expect(HtmlLocator.role('button', { name: 'Reconnect' }))
        .toBeDisabled(false)
        .expect(HtmlLocator.label('WebSocket URL'))
        .toBeDisabled()
    })
  )

  it.effect('typing in a keepalive field keeps its digits', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ConsoleNoDeps, props)
      s.type(HtmlLocator.label('Keepalive interval, s'), '1a5')
        .expect(HtmlLocator.label('Keepalive interval, s'))
        .toHaveValue('15')
    })
  )
})

describe('authorization', () => {
  it.effect('a server that asks for a token gets the auth panel, not the channels', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ConsoleNoDeps, props)
      s.given({
        ...idleModel,
        lastSessionId: 1,
        session: openSession(DXLinkAuthState.UNAUTHORIZED, false),
      })
        .expect(HtmlLocator.role('heading', { name: 'Authorization' }))
        .toExist()
        .expect(HtmlLocator.role('button', { name: 'Authorize' }))
        .toBeDisabled()
        .type(HtmlLocator.label('Token'), 'secret')
        .expect(HtmlLocator.role('button', { name: 'Authorize' }))
        .toBeDisabled(false)
        .expect(HtmlLocator.role('heading', { name: 'Channels' }))
        .toBeAbsent()
    })
  )

  it.effect('channels stay on screen while an authorized session re-authorizes', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ConsoleNoDeps, props)
      s.given({
        ...idleModel,
        lastSessionId: 1,
        session: openSession(DXLinkAuthState.AUTHORIZING, true),
        authToken: Redacted.make('secret'),
      })
        .expect(HtmlLocator.role('heading', { name: 'Channels' }))
        .toExist()
        .expect(HtmlLocator.role('heading', { name: 'Authorization' }))
        .toBeAbsent()
    })
  )
})

describe('channels area', () => {
  it.effect('an authorized console offers every registered service', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ConsoleNoDeps, props)
      s.given(authorizedModel)
        .expect(HtmlLocator.role('button', { name: 'Echo' }))
        .toExist()
        .expect(Locator.text('No channels open. Use the buttons above to open an Echo channel.'))
        .toExist()
    })
  )

  it.effect('a deployment that offers no services says so', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ConsoleNoDeps, {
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
      const s = yield* HtmlScene.make(ConsoleNoDeps, props)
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
      const s = yield* HtmlScene.make(ConsoleNoDeps, props)
      s.given(authorizedModel)
        .click(HtmlLocator.role('button', { name: 'Echo' }))
        .childEmit(Dialog, { _tag: 'RequestedClose', reason: 'escape-key' })
        .expect(HtmlLocator.role('heading', { name: 'New Echo channel' }))
        .toBeAbsent()
    })
  )
})
