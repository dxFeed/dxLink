import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import { Locator, Story } from '@effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Cause, Effect, Option } from 'effect'
import { AsyncResult } from 'effect/reactivity'

import { DXLinkAuthState, DXLinkConnectionState } from '@dxfeed/dxlink-api'

import { ClientBuildError } from './client'
import { EchoChannel, echoPlugin } from './echoPlugin.fixture'
import {
  ScrollChannelIntoView,
  SessionEvents,
  SessionMessage,
  type SessionProps,
  channelElementId,
  makeSession,
} from './session'

const { Session, SessionNoDeps } = makeSession([echoPlugin])

const baseProps: SessionProps = {
  sessionId: 1,
  params: {
    url: 'wss://example.test',
    keepaliveInterval: 30,
    keepaliveTimeout: 60,
    acceptKeepaliveTimeout: 60,
  },
  showChannels: true,
  cards: [],
}

const status = {
  connection: DXLinkConnectionState.CONNECTED,
  maybeAuth: Option.some(DXLinkAuthState.AUTHORIZED),
  maybeDetails: Option.none(),
}

describe('Session story', () => {
  it.effect('listens to its client for as long as it is mounted, keyed by the session', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      assert.deepStrictEqual(s.subscriptions, ['client:1'])
    })
  )

  it.effect('passes on what its client reports', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SessionNoDeps, baseProps)
      const error = { type: 'TIMEOUT', message: 'late', time: '10:00:00' }
      s.send(SessionMessage.ChangedClientStatus({ status }))
        .emitted(SessionEvents.ChangedStatus({ status }))
        .send(SessionMessage.ChangedAuthState({ auth: DXLinkAuthState.AUTHORIZING }))
        .emitted(SessionEvents.ChangedAuth({ auth: DXLinkAuthState.AUTHORIZING }))
        .send(SessionMessage.ReportedClientError({ error }))
        .emitted(SessionEvents.ReportedError({ error }))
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

describe('Session scene', () => {
  it.effect('shows nothing while the channels area is gated off', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(
        SessionNoDeps,
        { ...baseProps, showChannels: false },
        { slots: (h) => ({ toolbar: h.h2('Channels'), empty: h.p('No channels open.') }) }
      )
      s.expect(HtmlLocator.role('region', { name: 'Channels' }))
        .toBeAbsent()
        .expect(Locator.text('No channels open.'))
        .toBeAbsent()
    })
  )

  it.effect('shows the toolbar and the empty state while there is no card', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionNoDeps, baseProps, {
        slots: (h) => ({ toolbar: h.h2('Channels'), empty: h.p('No channels open.') }),
      })
      s.expect(HtmlLocator.role('region', { name: 'Channels' }))
        .toExist()
        .expect(HtmlLocator.role('heading', { name: 'Channels' }))
        .toExist()
        .expect(Locator.text('No channels open.'))
        .toExist()
    })
  )

  it.effect('places each card in an element of its own, scrolled into view as it appears', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(
        SessionNoDeps,
        {
          ...baseProps,
          cards: [
            { id: '1', kind: 'echo', config: { text: 'one' } },
            { id: '2', kind: 'other', config: null },
          ],
        },
        { slots: (h) => ({ toolbar: h.h2('Channels'), empty: h.p('No channels open.') }) }
      )
      s.expectMount(ScrollChannelIntoView())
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
      const s = yield* HtmlScene.make(
        SessionNoDeps,
        { ...baseProps, cards: [{ id: '1', kind: 'echo', config: { text: 'one' } }] },
        { slots: (h) => ({ toolbar: h.h2('Channels'), empty: h.p('No channels open.') }) }
      )
      s.expectMount(ScrollChannelIntoView())
        .childFailure(EchoChannel, '1', cause)
        .emitted(SessionEvents.FailedChannel({ channelId: '1', reason: Cause.pretty(cause) }))
        .expect(HtmlLocator.role('region', { name: 'Echo #1' }))
        .toExist()
        .expect(Locator.text('failed'))
        .toExist()
    })
  )
})
