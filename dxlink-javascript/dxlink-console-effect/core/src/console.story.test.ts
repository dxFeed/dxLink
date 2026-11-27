import { Story } from '@effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option, Redacted } from 'effect'

import { DXLinkAuthState, DXLinkConnectionState } from '@dxfeed/dxlink-api'

import {
  ReconnectClient,
  SetAuthToken,
  StampError,
  initialConsoleModel,
  makeConsole,
} from './console'
import { builtinConsoleConfig } from './domain/config'
import { emptyErrorLog } from './domain/error'
import { EchoConfigCodec, echoPlugin } from './echoPlugin.fixture'
import { ConsoleMessage, type ConsoleModel, Session } from './model'

const { ConsoleNoDeps } = makeConsole([echoPlugin])

const props = { config: builtinConsoleConfig() }

const params = {
  url: 'wss://example.test',
  keepaliveInterval: 30,
  keepaliveTimeout: 60,
  acceptKeepaliveTimeout: 60,
}

const initialModel = initialConsoleModel(builtinConsoleConfig())

const authorizedModel: ConsoleModel = {
  ...initialModel,
  lastSessionId: 1,
  session: Session.Open({
    sessionId: 1,
    params,
    status: {
      connection: DXLinkConnectionState.CONNECTED,
      maybeAuth: Option.some(DXLinkAuthState.AUTHORIZED),
      maybeDetails: Option.none(),
    },
    hasAuthorized: true,
  }),
}

const oneError = {
  errors: [{ id: 1, type: 'TIMEOUT', message: 'late', time: '10:00' }],
  nextId: 2,
}

describe('connection', () => {
  it.effect('the form is seeded from the configuration profile', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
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
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.send(ConsoleMessage.UpdatedConnectionField({ field: 'KeepaliveInterval', value: '1a5s' }))
      assert.strictEqual(s.model.form.keepaliveInterval, '15')
    })
  )

  it.effect('Connect starts a new session from the form and clears old errors', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given({ ...initialModel, errorLog: oneError })
        .send(
          ConsoleMessage.UpdatedConnectionField({ field: 'Url', value: ' wss://example.test ' })
        )
        .send(ConsoleMessage.ClickedConnect())
      assert.deepStrictEqual(s.model.session, Session.Opening({ sessionId: 1, params }))
      assert.deepStrictEqual(s.model.errorLog, emptyErrorLog())
    })
  )

  it.effect('Connect always opens a session of its own, so the client is always fresh', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given({ ...authorizedModel, form: { ...authorizedModel.form, url: params.url } }).send(
        ConsoleMessage.ClickedConnect()
      )
      assert.deepStrictEqual(s.model.session, Session.Opening({ sessionId: 2, params }))
    })
  )

  it.effect('the first status a session reports opens it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      const status = {
        connection: DXLinkConnectionState.CONNECTING,
        maybeAuth: Option.none(),
        maybeDetails: Option.none(),
      }
      s.given({
        ...initialModel,
        lastSessionId: 1,
        session: Session.Opening({ sessionId: 1, params }),
      }).send(ConsoleMessage.ChangedSessionStatus({ status }))
      assert.deepStrictEqual(
        s.model.session,
        Session.Open({ sessionId: 1, params, status, hasAuthorized: false })
      )
    })
  )

  it.effect('clearing the connection errors closes their list', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given({ ...initialModel, errorLog: oneError }).send(
        ConsoleMessage.RequestedOpenConnectionErrors()
      )
      assert.isTrue(s.model.isErrorListOpen)
      s.send(ConsoleMessage.ClickedClearConnectionErrors())
      assert.isFalse(s.model.isErrorListOpen)
      assert.deepStrictEqual(s.model.errorLog, { errors: [], nextId: 2 })
    })
  )

  it.effect('a session stays authorized through a reconnect flicker', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given(authorizedModel).send(
        ConsoleMessage.ChangedSessionStatus({
          status: {
            connection: DXLinkConnectionState.CONNECTING,
            maybeAuth: Option.none(),
            maybeDetails: Option.none(),
          },
        })
      )
      assert.strictEqual(s.model.session._tag, 'Open')
      assert.isTrue(s.model.session._tag === 'Open' && s.model.session.hasAuthorized)
    })
  )

  it.effect('Reconnect keeps the session and asks the same client to reconnect', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given(authorizedModel).send(ConsoleMessage.ClickedReconnect()).expectExact(ReconnectClient)
      assert.deepStrictEqual(s.pending[0]?.command.args, { sessionId: 1 })
      s.resolve(ReconnectClient, ConsoleMessage.SucceededReconnectClient())
      assert.deepStrictEqual(s.model.session, authorizedModel.session)
    })
  )

  it.effect('a client that cannot be built ends the session it was opened for', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given({
        ...initialModel,
        lastSessionId: 1,
        session: Session.Opening({ sessionId: 1, params }),
      })
        .send(ConsoleMessage.FailedOpenSession({ reason: 'bad url' }))
        .expectExact(StampError)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        type: 'CONNECT_FAILED',
        message: 'bad url',
      })
      s.resolve(
        StampError,
        ConsoleMessage.CompletedStampError({
          error: { type: 'CONNECT_FAILED', message: 'bad url', time: '10:00:00' },
        })
      )
      assert.deepStrictEqual(s.model.session, Session.Idle())
      assert.deepStrictEqual(s.model.errorLog.errors, [
        { id: 1, type: 'CONNECT_FAILED', message: 'bad url', time: '10:00:00' },
      ])
    })
  )

  it.effect('a failure to build the client does not end a session that is already open', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given(authorizedModel)
        .send(ConsoleMessage.FailedOpenSession({ reason: 'late' }))
        .resolve(
          StampError,
          ConsoleMessage.CompletedStampError({
            error: { type: 'CONNECT_FAILED', message: 'late', time: '10:00:00' },
          })
        )
      assert.deepStrictEqual(s.model.session, authorizedModel.session)
      assert.deepStrictEqual(s.model.errorLog.errors, [
        { id: 1, type: 'CONNECT_FAILED', message: 'late', time: '10:00:00' },
      ])
    })
  )

  it.effect('a reconnect that fails is reported in the connection log', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given(authorizedModel)
        .send(ConsoleMessage.ClickedReconnect())
        .resolve(
          ReconnectClient,
          ConsoleMessage.FailedReconnectClient({
            error: { type: 'CONSOLE', message: 'No connection is open.', time: '10:00:00' },
          })
        )
      assert.deepStrictEqual(s.model.errorLog.errors, [
        { id: 1, type: 'CONSOLE', message: 'No connection is open.', time: '10:00:00' },
      ])
    })
  )

  it.effect('what a session reports goes to the connection log', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given(authorizedModel).send(
        ConsoleMessage.ReportedSessionError({
          error: { type: 'TIMEOUT', message: 'late', time: '10:00:00' },
        })
      )
      assert.deepStrictEqual(s.model.errorLog.errors, [
        { id: 1, type: 'TIMEOUT', message: 'late', time: '10:00:00' },
      ])
    })
  )

  it.effect('an empty token is not submitted', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given({ ...authorizedModel, authToken: Redacted.make('   ') })
        .send(ConsoleMessage.SubmittedAuthToken())
        .expectNone()
    })
  )

  it.effect('a token is trimmed and sent to the client of the session', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given({ ...authorizedModel, authToken: Redacted.make(' secret ') })
        .send(ConsoleMessage.SubmittedAuthToken())
        .expectExact(SetAuthToken)
      const args = s.pending[0]?.command.args
      assert.isTrue(
        typeof args === 'object' &&
          args !== null &&
          'token' in args &&
          Redacted.isRedacted(args.token) &&
          Redacted.value(args.token) === 'secret'
      )
      s.resolve(SetAuthToken, ConsoleMessage.SucceededSetAuthToken())
    })
  )
})

describe('channels', () => {
  const config = EchoConfigCodec.encode({ text: 'hello' })

  it.effect('a request opens a card and closes the dialog', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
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
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given(authorizedModel)
        .send(ConsoleMessage.ClickedAddChannel({ kind: 'echo' }))
        .send(ConsoleMessage.RequestedCancelChannelRequest())
      assert.isFalse(s.model.isRequestDialogOpen)
      assert.deepStrictEqual(s.model.cards, [])
    })
  )

  it.effect('a request that arrives without an open session opens nothing', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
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
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given({ ...authorizedModel, cards: [{ id: '1', kind: 'echo', config }] })
        .send(ConsoleMessage.FailedSessionChannel({ channelId: '1', reason: 'exploded' }))
        .expectExact(StampError)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        type: 'CHANNEL_FAILED',
        message: 'Channel 1: exploded',
      })
      s.resolve(
        StampError,
        ConsoleMessage.CompletedStampError({
          error: { type: 'CHANNEL_FAILED', message: 'Channel 1: exploded', time: '12:00:00' },
        })
      )
      assert.strictEqual(s.model.errorLog.errors[0]?.type, 'CHANNEL_FAILED')
      assert.strictEqual(s.model.cards.length, 1)
    })
  )

  it.effect('disconnecting ends the session and drops its channels', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ConsoleNoDeps, props)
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
      const s = yield* Story.make(ConsoleNoDeps, props)
      s.given({ ...authorizedModel, cards: [{ id: '1', kind: 'echo', config }] }).send(
        ConsoleMessage.ClickedConnect()
      )
      assert.deepStrictEqual(s.model.cards, [])
    })
  )
})
