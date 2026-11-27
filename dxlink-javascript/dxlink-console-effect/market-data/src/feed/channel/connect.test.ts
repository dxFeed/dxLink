import { assert, describe, expect, it } from '@effect/vitest'
import { Effect, Exit, Layer, Option, Scope } from 'effect'
import { TestClock } from 'effect/testing'

import { DXLinkChannelState, DXLinkWebSocketClient } from '@dxfeed/dxlink-api'
import { DxLinkClient } from '@dxfeed/dxlink-console-effect-core'

import { candleSeries } from './candles.fixture'
import { FeedHandles } from '../live/service'
import { type FeedTarget, acquireWired, coalesce, connect, connectWith } from './connect'
import type { FeedChannelMessage } from './message'

const subscriptionsChannel = (channelId: string): FeedTarget => ({
  channelId,
  config: { view: 'Subscriptions', feed: '', space: '' },
})

const chartChannel = (channelId: string): FeedTarget => ({
  channelId,
  config: { view: 'Chart', feed: '', space: '' },
})

/** A real client that is not connected: channels opened on it queue what they are asked for. */
const unconnectedClient = Effect.sync(() => new DXLinkWebSocketClient())

const noClient = Effect.fail('no session')

/** Long enough for one gathered batch of signals to be flushed. */
const flush = TestClock.adjust('250 millis')

/**
 * Run `connect` for a channel in a scope of its own, as the console does, and observe the
 * channel while that scope is open and after it is closed.
 */
const connected = <Channel, During, After>(
  connect: (
    channel: Channel,
    emit: (message: FeedChannelMessage) => void
  ) => Effect.Effect<void, never, Scope.Scope | FeedHandles>,
  channel: Channel,
  whileConnected: Effect.Effect<During, never, FeedHandles>,
  afterRelease: Effect.Effect<After, never, FeedHandles>
) =>
  Effect.gen(function* () {
    const emitted: Array<FeedChannelMessage> = []
    const scope = yield* Scope.make()
    yield* Effect.forkIn(
      Effect.scoped(
        connect(channel, (message) => {
          emitted.push(message)
        })
      ),
      scope,
      { startImmediately: true }
    )
    const during = yield* whileConnected
    yield* Scope.close(scope, Exit.void)
    const after = yield* afterRelease

    return { emitted, during, after }
  })

const handleTagOf = (channelId: string) =>
  Effect.gen(function* () {
    const handles = yield* FeedHandles
    const maybeHandle = yield* handles.get(channelId)

    return Option.map(maybeHandle, (handle) => handle._tag)
  })

it.layer(FeedHandles.layer, { buildPerTest: true })('connect', (it) => {
  it.effect(
    'a subscriptions channel holds its feed while connected and releases it with the scope',
    () =>
      Effect.gen(function* () {
        const result = yield* connected(
          connectWith(unconnectedClient),
          subscriptionsChannel('feed-1'),
          handleTagOf('feed-1'),
          handleTagOf('feed-1')
        )

        expect(result.during).toEqual(Option.some('Feed'))
        expect(result.after).toEqual(Option.none())
        expect(result.emitted).toHaveLength(1)
        expect(result.emitted[0]).toMatchObject({
          _tag: 'SucceededOpenChannel',
          channelState: DXLinkChannelState.REQUESTED,
        })
      })
  )

  it.effect('the live side opens its channel on the client of the session', () =>
    Effect.gen(function* () {
      const session = Layer.succeed(DxLinkClient, new DXLinkWebSocketClient())
      const result = yield* connected(
        (channel, emit) => Effect.provide(connect(channel, emit), session),
        { channelId: 'feed-session', maybeConfig: Option.some(subscriptionsChannel('').config) },
        handleTagOf('feed-session'),
        handleTagOf('feed-session')
      )

      expect(result.during).toEqual(Option.some('Feed'))
      expect(result.after).toEqual(Option.none())
      expect(result.emitted.map((message) => message._tag)).toEqual(['SucceededOpenChannel'])
    })
  )

  it.effect('a card whose config could not be read reports a failed open and opens nothing', () =>
    Effect.gen(function* () {
      const session = Layer.succeed(DxLinkClient, new DXLinkWebSocketClient())
      const result = yield* connected(
        (channel, emit) => Effect.provide(connect(channel, emit), session),
        { channelId: 'feed-unreadable', maybeConfig: Option.none() },
        handleTagOf('feed-unreadable'),
        Effect.void
      )

      assert.deepStrictEqual(result.during, Option.none())
      expect(result.emitted).toEqual([
        {
          _tag: 'FailedOpenChannel',
          error: {
            type: 'CONSOLE',
            message: 'The configuration of this Feed channel could not be read',
            time: expect.any(String),
          },
        },
      ])
    })
  )

  it.effect('a chart channel holds its handle while connected and releases it with the scope', () =>
    Effect.gen(function* () {
      const result = yield* connected(
        connectWith(unconnectedClient),
        chartChannel('chart-1'),
        handleTagOf('chart-1'),
        handleTagOf('chart-1')
      )

      expect(result.during).toEqual(Option.some('Candles'))
      expect(result.after).toEqual(Option.none())
      expect(result.emitted.map((message) => message._tag)).toEqual(['SucceededOpenChannel'])
    })
  )

  it.effect('a failed open is emitted as a Message and leaves nothing behind', () =>
    Effect.gen(function* () {
      const subscriptions = yield* connected(
        connectWith(noClient),
        subscriptionsChannel('feed-2'),
        handleTagOf('feed-2'),
        Effect.void
      )
      const chart = yield* connected(
        connectWith(noClient),
        chartChannel('chart-3'),
        handleTagOf('chart-3'),
        Effect.void
      )

      expect(subscriptions.during).toEqual(Option.none())
      expect(subscriptions.emitted).toHaveLength(1)
      expect(subscriptions.emitted[0]).toMatchObject({
        _tag: 'FailedOpenChannel',
        error: { type: 'CONSOLE', message: 'Feed channel opened without an active connection' },
      })
      expect(chart.during).toEqual(Option.none())
      expect(chart.emitted).toHaveLength(1)
      expect(chart.emitted[0]).toMatchObject({
        _tag: 'FailedOpenChannel',
        error: { message: 'Feed chart channel opened without an active connection' },
      })
    })
  )

  it.effect('what the channel reports while connected is emitted after the open result', () =>
    Effect.gen(function* () {
      const result = yield* connected(
        connectWith(unconnectedClient),
        subscriptionsChannel('feed-3'),
        Effect.gen(function* () {
          const handles = yield* FeedHandles
          const maybeHandle = yield* handles.get('feed-3')
          yield* Effect.sync(() => {
            Option.map(maybeHandle, (handle) =>
              handle._tag === 'Feed' ? handle.feed.close() : undefined
            )
          })
          yield* flush
        }),
        Effect.void
      )

      expect(result.emitted.map((message) => message._tag)).toEqual([
        'SucceededOpenChannel',
        'ChangedChannelState',
      ])
      expect(result.emitted[1]).toEqual({
        _tag: 'ChangedChannelState',
        channelState: DXLinkChannelState.CLOSED,
      })
    })
  )
})

describe('coalesce', () => {
  it('keeps the latest complete candle series for each consecutive generation', () => {
    const first = { _tag: 'Candles', generation: 1, candles: candleSeries(2) } as const
    const removal = { ...first, candles: candleSeries(1) }
    const next = { ...first, generation: 2, candles: [] }
    expect(coalesce([first, removal, next])).toEqual([removal, next])
  })

  it('merges runs of event signals and keeps other signals in order', () => {
    const quote = { eventType: 'Quote', eventSymbol: 'AAPL' }
    const trade = { eventType: 'Trade', eventSymbol: 'AAPL' }

    expect(
      coalesce([
        { _tag: 'Events', events: [quote] },
        { _tag: 'Events', events: [trade] },
        { _tag: 'Candles', generation: 1, candles: candleSeries(3) },
        { _tag: 'Events', events: [quote] },
      ])
    ).toEqual([
      { _tag: 'Events', events: [quote, trade] },
      { _tag: 'Candles', generation: 1, candles: candleSeries(3) },
      { _tag: 'Events', events: [quote] },
    ])
  })
})

describe('acquireWired', () => {
  it.effect('closes the object it built when wiring it throws', () =>
    Effect.gen(function* () {
      const calls = { closed: 0 }
      const outcome = yield* Effect.flip(
        acquireWired(
          () => 'live',
          () => {
            throw new Error('listener refused')
          },
          () => {
            calls.closed += 1
          }
        )
      )

      expect(outcome.message).toBe('listener refused')
      expect(calls.closed).toBe(1)
    })
  )

  it.effect('reports the wiring failure even when closing throws as well', () =>
    Effect.gen(function* () {
      const outcome = yield* Effect.flip(
        acquireWired(
          () => 'live',
          () => {
            throw new Error('listener refused')
          },
          () => {
            throw new Error('close refused')
          }
        )
      )

      expect(outcome.message).toBe('listener refused')
    })
  )

  it.effect('has nothing to close when the object could not be built', () =>
    Effect.gen(function* () {
      const calls = { closed: 0 }
      const outcome = yield* Effect.flip(
        acquireWired(
          (): string => {
            throw new Error('no client')
          },
          (live) => live,
          () => {
            calls.closed += 1
          }
        )
      )

      expect(outcome.message).toBe('no client')
      expect(calls.closed).toBe(0)
    })
  )

  it.effect('returns what the wiring made and leaves the object open', () =>
    Effect.gen(function* () {
      const calls = { closed: 0 }
      const wired = yield* acquireWired(
        () => 'live',
        (live) => `${live} and wired`,
        () => {
          calls.closed += 1
        }
      )

      expect(wired).toBe('live and wired')
      expect(calls.closed).toBe(0)
    })
  )
})
