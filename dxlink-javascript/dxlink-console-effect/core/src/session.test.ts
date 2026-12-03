import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator, Story } from 'effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Cause, Effect, Layer, Option, Stream } from 'effect'
import { AsyncResult } from 'effect/reactivity'

import { DXLinkAuthState, DXLinkConnectionState } from '@dxfeed/dxlink-api'

import { AuthForm, AuthFormEvents } from './authForm'
import { ClientBuildError, DxLinkClientFactory, makeClientLayer } from './client'
import { makeFakeClients } from './client.fixture'
import { EchoChannel, echoPlugin } from './echoPlugin.fixture'
import type { ConnectionSummary } from './model'
import {
  ReconnectClient,
  ScrollChannelIntoView,
  SessionEvents,
  SessionMessage,
  type SessionModel,
  type SessionProps,
  SessionReport,
  channelElementId,
  initialSessionModel,
  makeSession,
  sessionGate,
  streamClientReports,
} from './session'

const { Session, SessionNoDeps } = makeSession([echoPlugin])

const params = {
  url: 'wss://example.test',
  keepaliveInterval: 30,
  keepaliveTimeout: 60,
  acceptKeepaliveTimeout: 60,
}

const baseProps: SessionProps = { sessionId: 1, params, cards: [] }

const details = {
  clientVersion: 'DXF-JS/test',
  maybeServerVersion: Option.some('1.0-test'),
  maybeServerKeepaliveTimeout: Option.some(60),
}

const connection = (state: DXLinkConnectionState) =>
  SessionReport.ChangedConnection({
    status: {
      connection: state,
      maybeDetails:
        state === DXLinkConnectionState.NOT_CONNECTED ? Option.none() : Option.some(details),
    },
  })
const auth = (state: DXLinkAuthState) => SessionReport.ChangedAuth({ auth: state })
const reports = (...all: ReadonlyArray<SessionReport>) =>
  SessionMessage.ReceivedClientReports({ reports: all })

const summary = (state: DXLinkConnectionState, isAuthorized: boolean): SessionEvents => {
  const value: ConnectionSummary = {
    connection: state,
    maybeDetails:
      state === DXLinkConnectionState.NOT_CONNECTED ? Option.none() : Option.some(details),
    isAuthorized,
  }
  return SessionEvents.ChangedConnection({ connection: value })
}

const authorizedModel: SessionModel = {
  status: { connection: DXLinkConnectionState.CONNECTED, maybeDetails: Option.some(details) },
  maybeAuth: Option.some(DXLinkAuthState.AUTHORIZED),
  hasAuthorized: true,
}

const sceneOf = (props: SessionProps) =>
  HtmlScene.make(SessionNoDeps, props, {
    slots: (h) => ({ toolbar: h.h2('Channels'), empty: h.p('No channels open.') }),
  })

describe('Session story', () => {
  it.effect('listens to its client for as long as it is mounted, keyed by the session', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      assert.deepStrictEqual(s.subscriptions, ['client:1'])
      assert.deepStrictEqual(s.model, initialSessionModel())
    })
  )

  it.effect('a server that needs no token: no form, then the channels', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      // NOTE: the client is CONNECTED once the server's SETUP arrives, and its getter says
      // UNAUTHORIZED before the server has reported anything: no form may flash here.
      s.send(reports(connection(DXLinkConnectionState.CONNECTED))).emitted(
        summary(DXLinkConnectionState.CONNECTED, false)
      )
      assert.isTrue(Option.isNone(sessionGate(s.model).maybeChallenge))
      assert.isFalse(sessionGate(s.model).hasChannelsArea)
      s.send(reports(auth(DXLinkAuthState.AUTHORIZED))).emitted(
        summary(DXLinkConnectionState.CONNECTED, true)
      )
      assert.deepStrictEqual(sessionGate(s.model), {
        maybeChallenge: Option.none(),
        hasChannelsArea: true,
        isAuthorized: true,
      })
    })
  )

  it.effect('a server that requires a token challenges, and a token authorizes', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      s.send(
        reports(connection(DXLinkConnectionState.CONNECTED), auth(DXLinkAuthState.UNAUTHORIZED))
      ).emitted(summary(DXLinkConnectionState.CONNECTED, false))
      assert.deepStrictEqual(sessionGate(s.model), {
        maybeChallenge: Option.some({ isAuthorizing: false }),
        hasChannelsArea: false,
        isAuthorized: false,
      })
      s.send(reports(auth(DXLinkAuthState.AUTHORIZING)))
      assert.deepStrictEqual(
        sessionGate(s.model).maybeChallenge,
        Option.some({ isAuthorizing: true })
      )
      s.send(reports(auth(DXLinkAuthState.AUTHORIZED))).emitted(
        summary(DXLinkConnectionState.CONNECTED, true)
      )
      assert.deepStrictEqual(sessionGate(s.model), {
        maybeChallenge: Option.none(),
        hasChannelsArea: true,
        isAuthorized: true,
      })
    })
  )

  it.effect('an auth report from before the connection changed is not read as its state', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      // A cached token: the client authorizes while CONNECTING, then sets CONNECTED just
      // before it reports AUTHORIZED.
      s.send(reports(auth(DXLinkAuthState.AUTHORIZING), auth(DXLinkAuthState.UNAUTHORIZED)))
      s.send(reports(connection(DXLinkConnectionState.CONNECTED))).emitted(
        summary(DXLinkConnectionState.CONNECTED, false)
      )
      assert.isTrue(Option.isNone(sessionGate(s.model).maybeChallenge))
    })
  )

  it.effect('the channels stay through a reconnect, but adding one waits for authorization', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      s.given(authorizedModel)
        .send(reports(connection(DXLinkConnectionState.CONNECTING)))
        .emitted(summary(DXLinkConnectionState.CONNECTING, false))
      assert.deepStrictEqual(sessionGate(s.model), {
        maybeChallenge: Option.none(),
        hasChannelsArea: true,
        isAuthorized: false,
      })
      s.send(
        reports(connection(DXLinkConnectionState.CONNECTED), auth(DXLinkAuthState.AUTHORIZED))
      ).emitted(summary(DXLinkConnectionState.CONNECTED, true))
      assert.isTrue(sessionGate(s.model).isAuthorized)
    })
  )

  it.effect('a token the server rejects after it was authorized challenges again', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      s.given(authorizedModel)
        .send(reports(auth(DXLinkAuthState.AUTHORIZING)))
        .emitted(summary(DXLinkConnectionState.CONNECTED, false))
        .send(reports(auth(DXLinkAuthState.UNAUTHORIZED)))
      assert.deepStrictEqual(sessionGate(s.model), {
        maybeChallenge: Option.some({ isAuthorizing: false }),
        hasChannelsArea: true,
        isAuthorized: false,
      })
    })
  )

  it.effect('a cached token rejected on reconnect ends in a lost connection, with its reason', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      const error = {
        type: 'UNAUTHORIZED',
        message: 'Authorization refused by the server',
        time: '10:00:00',
      }
      s.given(authorizedModel)
        .send(reports(connection(DXLinkConnectionState.CONNECTING)))
        .emitted(summary(DXLinkConnectionState.CONNECTING, false))
        .send(reports(auth(DXLinkAuthState.AUTHORIZING), auth(DXLinkAuthState.UNAUTHORIZED)))
      // NOTE: still CONNECTING, so no form: the server closes a rejected connection.
      assert.isTrue(Option.isNone(sessionGate(s.model).maybeChallenge))
      s.send(
        reports(
          connection(DXLinkConnectionState.NOT_CONNECTED),
          auth(DXLinkAuthState.UNAUTHORIZED),
          SessionReport.ReportedError({ error })
        )
      ).emitted(
        SessionEvents.ReportedError({ error }),
        summary(DXLinkConnectionState.NOT_CONNECTED, false)
      )
      assert.isTrue(Option.isNone(sessionGate(s.model).maybeChallenge))
    })
  )

  it.effect('what the client reports in one burst is taken at once, its errors in order', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      const first = { type: 'TIMEOUT', message: 'late', time: '10:00:00' }
      const second = { type: 'CONNECTION_LOST', message: 'gone', time: '10:00:01' }
      s.send(
        reports(
          SessionReport.ReportedError({ error: first }),
          SessionReport.ReportedError({ error: second })
        )
      ).emitted(
        SessionEvents.ReportedError({ error: first }),
        SessionEvents.ReportedError({ error: second })
      )
    })
  )

  it.effect('Reconnect asks the same client to reconnect, and a failure is logged', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      const error = { type: 'CONSOLE', message: 'boom', time: '10:00:00' }
      s.given(authorizedModel)
        .send(SessionMessage.ClickedReconnect())
        .expectExact(ReconnectClient)
        .resolve(ReconnectClient, SessionMessage.FailedReconnectClient({ error }))
        .emitted(SessionEvents.ReportedError({ error }))
    })
  )

  it.effect('Reconnect does nothing while the client is not connected', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      s.send(SessionMessage.ClickedReconnect()).expectNone()
    })
  )

  it.effect('reports a client that could not be built', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Session, baseProps)
      s.layerFailed(
        AsyncResult.failure(Cause.fail(new ClientBuildError({ cause: new Error('Invalid URL') })))
      ).emitted(SessionEvents.FailedOpen({ reason: 'Invalid URL' }))
    })
  )
})

describe('the client of a session', () => {
  it.effect('reports what connect reports at once, such as an invalid URL', () =>
    Effect.gen(function* () {
      const fake = makeFakeClients()
      const context = yield* Layer.build(
        makeClientLayer({ ...params, url: 'not a url' }).pipe(
          Layer.provide(Layer.succeed(DxLinkClientFactory, fake.factory))
        )
      )
      const messages = yield* Stream.runCollect(
        streamClientReports.pipe(Stream.take(1), Stream.provideContext(context))
      )
      const [message] = messages
      assert.isTrue(message !== undefined && message._tag === 'ReceivedClientReports')
      const received =
        message !== undefined && message._tag === 'ReceivedClientReports' ? message.reports : []
      assert.deepStrictEqual(
        received.map((report) =>
          report._tag === 'ChangedConnection'
            ? report.status.connection
            : report._tag === 'ChangedAuth'
              ? report.auth
              : `${report.error.type}: ${report.error.message}`
        ),
        [
          DXLinkConnectionState.CONNECTING,
          DXLinkConnectionState.NOT_CONNECTED,
          DXLinkAuthState.UNAUTHORIZED,
          'CONNECT_FAILED: Unable to connect: Invalid URL: not a url',
        ]
      )
    }).pipe(Effect.scoped)
  )

  it.effect('stops reporting before the client is closed', () =>
    Effect.gen(function* () {
      const fake = makeFakeClients()
      yield* Effect.scoped(
        Layer.build(
          makeClientLayer(params).pipe(
            Layer.provide(Layer.succeed(DxLinkClientFactory, fake.factory))
          )
        )
      )
      const [client] = fake.clients
      assert.strictEqual(client?.getConnectionState(), DXLinkConnectionState.NOT_CONNECTED)
      assert.isFalse(fake.server().isStarted)
    })
  )
})

describe('Session scene', () => {
  it.effect('shows nothing while its client is connecting', () =>
    Effect.gen(function* () {
      const s = yield* sceneOf(baseProps)
      s.expect(HtmlLocator.role('region', { name: 'Session' }))
        .toBeAbsent()
        .expect(HtmlLocator.role('region', { name: 'Channels' }))
        .toBeAbsent()
    })
  )

  it.effect('a connected session shows the versions and Reconnect', () =>
    Effect.gen(function* () {
      const s = yield* sceneOf(baseProps)
      s.given(authorizedModel)
        .expect(HtmlLocator.role('region', { name: 'Session' }))
        .toExist()
        .expect(Locator.text(': DXF-JS/test'))
        .toExist()
        .expect(Locator.text(': 1.0-test'))
        .toExist()
        .click(HtmlLocator.role('button', { name: 'Reconnect' }))
        .resolve(ReconnectClient, SessionMessage.SucceededReconnectClient())
    })
  )

  it.effect('a challenged session shows the token form, not the channels', () =>
    Effect.gen(function* () {
      const error = { type: 'CONSOLE', message: 'refused', time: '10:00:00' }
      const s = yield* sceneOf(baseProps)
      s.given({
        ...authorizedModel,
        maybeAuth: Option.some(DXLinkAuthState.UNAUTHORIZED),
        hasAuthorized: false,
      })
        .expect(HtmlLocator.role('region', { name: 'Channels' }))
        .toBeAbsent()
        .childEmit(AuthForm, 'auth', AuthFormEvents.ReportedError({ error }))
        .emitted(SessionEvents.ReportedError({ error }))
    })
  )

  it.effect('shows the toolbar and the empty state while there is no card', () =>
    Effect.gen(function* () {
      const s = yield* sceneOf(baseProps)
      s.given(authorizedModel)
        .expect(HtmlLocator.role('region', { name: 'Channels' }))
        .toExist()
        .expect(HtmlLocator.role('heading', { name: 'Channels' }))
        .toExist()
        .expect(Locator.text('No channels open.'))
        .toExist()
    })
  )

  it.effect('places each card in an element of its own, scrolled into view as it appears', () =>
    Effect.gen(function* () {
      const s = yield* sceneOf({
        ...baseProps,
        cards: [
          { id: '1', kind: 'echo', config: { text: 'one' } },
          { id: '2', kind: 'other', config: null },
        ],
      })
      s.given(authorizedModel)
        .expectMount(ScrollChannelIntoView())
        .expect(Locator.attr('id', channelElementId('1')))
        .toExist()
        .expect(Locator.attr('id', channelElementId('2')))
        .toBeAbsent()
        .expect(Locator.text('No channels open.'))
        .toBeAbsent()
    })
  )

  it.effect('a channel that fails shows a failed card and is reported', () =>
    Effect.gen(function* () {
      const cause = Cause.die(new Error('exploded'))
      const s = yield* sceneOf({
        ...baseProps,
        cards: [{ id: '1', kind: 'echo', config: { text: 'one' } }],
      })
      s.given(authorizedModel)
        .expectMount(ScrollChannelIntoView())
        .childFailure(EchoChannel, '1', cause)
        .emitted(SessionEvents.FailedChannel({ channelId: '1', reason: Cause.pretty(cause) }))
        .expect(HtmlLocator.role('region', { name: 'Echo #1' }))
        .toExist()
        .expect(Locator.text('failed'))
        .toExist()
    })
  )
})
