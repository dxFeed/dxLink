import { Story } from 'effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { DXLinkConnectionState } from '@dxfeed/dxlink-api'

import { StampError, initialConsoleModel, makeConsole } from './console'
import { builtinConsoleConfig } from './domain/config'
import { emptyErrorLog } from './domain/error'
import { EchoConfigCodec, echoPlugin } from './echoPlugin.fixture'
import {
  type ConnectionSummary,
  ConsoleMessage,
  type ConsoleModel,
  Session,
  connectingSummary,
} from './model'

const { Console } = makeConsole([echoPlugin])

const props = { config: builtinConsoleConfig() }

const params = {
  url: 'wss://example.test',
  keepaliveInterval: 30,
  keepaliveTimeout: 60,
  acceptKeepaliveTimeout: 60,
}

const initialModel = initialConsoleModel(builtinConsoleConfig())

const authorized: ConnectionSummary = {
  connection: DXLinkConnectionState.CONNECTED,
  maybeDetails: Option.none(),
  isAuthorized: true,
}

const authorizedModel: ConsoleModel = {
  ...initialModel,
  lastSessionId: 1,
  session: Session.Open({ sessionId: 1, params, connection: authorized }),
}

const oneError = {
  errors: [{ id: 1, type: 'TIMEOUT', message: 'late', time: '10:00' }],
  nextId: 2,
}

const stamped = (type: string, message: string) =>
  ConsoleMessage.CompletedStampError({ error: { type, message, time: '10:00:00' } })

describe('connection', () => {
  it.effect('the form is seeded from the configuration profile', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      assert.deepStrictEqual(s.model.form, {
        url: '',
        keepaliveInterval: '30',
        keepaliveTimeout: '60',
        acceptKeepalive: '60',
      })
    })
  )

  it.effect('keepalive fields keep digits only', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.send(ConsoleMessage.UpdatedConnectionField({ field: 'KeepaliveInterval', value: '1a5s' }))
      assert.strictEqual(s.model.form.keepaliveInterval, '15')
    })
  )

  it.effect('Connect starts a new session from the form and clears old errors', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given({ ...initialModel, errorLog: oneError })
        .send(
          ConsoleMessage.UpdatedConnectionField({ field: 'Url', value: ' wss://example.test ' })
        )
        .send(ConsoleMessage.ClickedConnect())
      assert.deepStrictEqual(
        s.model.session,
        Session.Open({ sessionId: 1, params, connection: connectingSummary() })
      )
      assert.deepStrictEqual(s.model.errorLog, emptyErrorLog())
    })
  )

  it.effect('Connect always opens a session of its own, so the client is always fresh', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given({ ...authorizedModel, form: { ...authorizedModel.form, url: params.url } }).send(
        ConsoleMessage.ClickedConnect()
      )
      assert.deepStrictEqual(
        s.model.session,
        Session.Open({ sessionId: 2, params, connection: connectingSummary() })
      )
    })
  )

  for (const [name, value] of [
    ['an empty', ''],
    ['a zero', '0'],
    ['an out-of-range', '2147484'],
  ] as const) {
    it.effect(`Connect does nothing with ${name} keepalive interval`, () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Console, props)
        s.send(ConsoleMessage.UpdatedConnectionField({ field: 'KeepaliveInterval', value })).send(
          ConsoleMessage.ClickedConnect()
        )
        assert.deepStrictEqual(s.model.session, Session.Idle())
      })
    )
  }

  it.effect('Connect does nothing while a keepalive timeout is zero', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.send(ConsoleMessage.UpdatedConnectionField({ field: 'AcceptKeepalive', value: '0' }))
        .send(ConsoleMessage.ClickedConnect())
        .send(ConsoleMessage.UpdatedConnectionField({ field: 'AcceptKeepalive', value: '' }))
        .send(ConsoleMessage.UpdatedConnectionField({ field: 'KeepaliveTimeout', value: '0' }))
        .send(ConsoleMessage.ClickedConnect())
      assert.deepStrictEqual(s.model.session, Session.Idle())
    })
  )

  it.effect('the connection the open session reports is kept', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given(authorizedModel).send(
        ConsoleMessage.ChangedSessionConnection({
          sessionId: 1,
          connection: { ...authorized, connection: DXLinkConnectionState.NOT_CONNECTED },
        })
      )
      assert.deepStrictEqual(
        s.model.session,
        Session.Open({
          sessionId: 1,
          params,
          connection: { ...authorized, connection: DXLinkConnectionState.NOT_CONNECTED },
        })
      )
    })
  )

  it.effect('clearing the connection errors closes their list', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given({ ...initialModel, errorLog: oneError }).send(
        ConsoleMessage.RequestedOpenConnectionErrors()
      )
      assert.isTrue(s.model.isErrorListOpen)
      s.send(ConsoleMessage.ClickedClearConnectionErrors())
      assert.isFalse(s.model.isErrorListOpen)
      assert.deepStrictEqual(s.model.errorLog, { errors: [], nextId: 2 })
    })
  )

  it.effect('a client that cannot be built ends the session it was opened for', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given({
        ...initialModel,
        lastSessionId: 1,
        session: Session.Open({ sessionId: 1, params, connection: connectingSummary() }),
      })
        .send(ConsoleMessage.FailedOpenSession({ sessionId: 1, reason: 'bad url' }))
        .expectExact(StampError)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        type: 'CONNECT_FAILED',
        message: 'bad url',
      })
      s.resolve(StampError, stamped('CONNECT_FAILED', 'bad url'))
      assert.deepStrictEqual(s.model.session, Session.Idle())
      assert.deepStrictEqual(s.model.errorLog.errors, [
        { id: 1, type: 'CONNECT_FAILED', message: 'bad url', time: '10:00:00' },
      ])
    })
  )

  it.effect('a session that fails is logged with its cause and ends', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given({ ...authorizedModel, cards: [{ id: '1', kind: 'echo', config: null }] })
        .send(ConsoleMessage.FailedSession({ sessionId: 1, reason: 'Error: exploded' }))
        .expectExact(StampError)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        type: 'CONSOLE',
        message: 'The session failed: Error: exploded',
      })
      s.resolve(StampError, stamped('CONSOLE', 'The session failed: Error: exploded'))
      assert.deepStrictEqual(s.model.session, Session.Idle())
      assert.deepStrictEqual(s.model.cards, [])
    })
  )

  it.effect('what the open session reports goes to the connection log', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given(authorizedModel).send(
        ConsoleMessage.ReportedSessionError({
          sessionId: 1,
          error: { type: 'TIMEOUT', message: 'late', time: '10:00:00' },
        })
      )
      assert.deepStrictEqual(s.model.errorLog.errors, [
        { id: 1, type: 'TIMEOUT', message: 'late', time: '10:00:00' },
      ])
    })
  )
})

describe('a session the console no longer has open', () => {
  const error = { type: 'TIMEOUT', message: 'late', time: '10:00:00' }
  const staleEvents = [
    ConsoleMessage.ChangedSessionConnection({
      sessionId: 1,
      connection: { ...authorized, connection: DXLinkConnectionState.NOT_CONNECTED },
    }),
    ConsoleMessage.ReportedSessionError({ sessionId: 1, error }),
    ConsoleMessage.FailedOpenSession({ sessionId: 1, reason: 'bad url' }),
    ConsoleMessage.FailedSessionChannel({ sessionId: 1, channelId: '1', reason: 'exploded' }),
    ConsoleMessage.FailedSession({ sessionId: 1, reason: 'exploded' }),
  ]

  it.effect('is ignored once a newer session is open', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      const current: ConsoleModel = {
        ...authorizedModel,
        lastSessionId: 2,
        session: Session.Open({ sessionId: 2, params, connection: authorized }),
        cards: [{ id: '1', kind: 'echo', config: null }],
      }
      s.given(current)
      for (const event of staleEvents) {
        s.send(event).expectNone()
      }
      assert.deepStrictEqual(s.model, current)
    })
  )

  it.effect('is ignored once the console is disconnected', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given(authorizedModel).send(ConsoleMessage.ClickedDisconnect())
      const idle = s.model
      for (const event of staleEvents) {
        s.send(event).expectNone()
      }
      assert.deepStrictEqual(s.model, idle)
    })
  )
})

describe('channels', () => {
  const config = EchoConfigCodec.encode({ text: 'hello' })

  it.effect('a request opens a card and closes the dialog', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given(authorizedModel).send(ConsoleMessage.ClickedAddChannel({ kind: 'echo' }))
      assert.isTrue(s.model.isRequestDialogOpen)
      assert.deepStrictEqual(s.model.maybeRequestKind, Option.some('echo'))
      s.send(ConsoleMessage.RequestedOpenChannel({ kind: 'echo', config }))
        .send(ConsoleMessage.ClickedAddChannel({ kind: 'echo' }))
        .send(ConsoleMessage.RequestedOpenChannel({ kind: 'echo', config }))
      assert.isFalse(s.model.isRequestDialogOpen)
      assert.deepStrictEqual(s.model.cards, [
        { id: '1', kind: 'echo', config },
        { id: '2', kind: 'echo', config },
      ])
      assert.strictEqual(s.model.nextChannelId, 3)
    })
  )

  it.effect('cancelling a request opens nothing', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given(authorizedModel)
        .send(ConsoleMessage.ClickedAddChannel({ kind: 'echo' }))
        .send(ConsoleMessage.RequestedCancelChannelRequest())
      assert.isFalse(s.model.isRequestDialogOpen)
      assert.deepStrictEqual(s.model.cards, [])
    })
  )

  it.effect('a request that arrives without an open session opens nothing', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given({
        ...initialModel,
        isRequestDialogOpen: true,
        maybeRequestKind: Option.some('echo'),
      }).send(ConsoleMessage.RequestedOpenChannel({ kind: 'echo', config }))
      assert.isFalse(s.model.isRequestDialogOpen)
      assert.deepStrictEqual(s.model.cards, [])
    })
  )

  it.effect('a failed channel is reported in the connection log', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given({ ...authorizedModel, cards: [{ id: '1', kind: 'echo', config }] })
        .send(
          ConsoleMessage.FailedSessionChannel({ sessionId: 1, channelId: '1', reason: 'exploded' })
        )
        .expectExact(StampError)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        type: 'CHANNEL_FAILED',
        message: 'Channel 1: exploded',
      })
      s.resolve(StampError, stamped('CHANNEL_FAILED', 'Channel 1: exploded'))
      assert.strictEqual(s.model.errorLog.errors[0]?.type, 'CHANNEL_FAILED')
      assert.strictEqual(s.model.cards.length, 1)
    })
  )

  it.effect('disconnecting ends the session and drops its channels', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given({
        ...authorizedModel,
        nextChannelId: 2,
        cards: [{ id: '1', kind: 'echo', config }],
      }).send(ConsoleMessage.ClickedDisconnect())
      assert.deepStrictEqual(s.model.session, Session.Idle())
      assert.deepStrictEqual(s.model.cards, [])
      assert.strictEqual(s.model.nextChannelId, 2)
    })
  )

  it.effect('connecting again drops the cards of the old session', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Console, props)
      s.given({ ...authorizedModel, cards: [{ id: '1', kind: 'echo', config }] }).send(
        ConsoleMessage.ClickedConnect()
      )
      assert.deepStrictEqual(s.model.cards, [])
    })
  )
})
