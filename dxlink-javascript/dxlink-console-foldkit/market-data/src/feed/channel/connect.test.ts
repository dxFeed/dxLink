import { Effect, Exit, Layer, Option, Scope } from 'effect'
import { describe, expect, test } from 'vitest'

import { DXLinkChannelState, DXLinkWebSocketClient } from '@dxfeed/dxlink-api'
import { DxLinkClient } from '@dxfeed/dxlink-console-foldkit-core'

import { candleSeries } from './candles.fixture'
import { FeedHandles } from '../live/service'
import { acquireWired, coalesce, connect, connectWith } from './connect'
import type { FeedChannelMessage } from './message'
import type { FeedChannelModel } from './model'
import { initialFeedChannelModel } from './update'

const run = <A>(effect: Effect.Effect<A, never, FeedHandles>): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, FeedHandles.layer))

const subscriptionsChannel = (channelId: string): FeedChannelModel =>
  initialFeedChannelModel(channelId, { view: 'Subscriptions', feed: '', space: '' })

const chartChannel = (channelId: string): FeedChannelModel =>
  initialFeedChannelModel(channelId, { view: 'Chart', feed: '', space: '' })

/** A real client that is not connected: channels opened on it queue what they are asked for. */
const unconnectedClient = Effect.sync(() => new DXLinkWebSocketClient())

const noClient = Effect.fail('no session')

/** Long enough for one gathered batch of signals to be flushed. */
const flush = Effect.sleep('250 millis')

/**
 * Run `connect` for a channel in a scope of its own, as the console does, and observe the
 * channel while that scope is open and after it is closed.
 */
const connected = <During, After>(
  connect: (
    channel: FeedChannelModel,
    emit: (message: FeedChannelMessage) => void
  ) => Effect.Effect<void, never, Scope.Scope | FeedHandles>,
  channel: FeedChannelModel,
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

describe('connect', () => {
  test('a subscriptions channel holds its feed while connected and releases it with the scope', async () => {
    const result = await run(
      connected(
        connectWith(unconnectedClient),
        subscriptionsChannel('feed-1'),
        handleTagOf('feed-1'),
        handleTagOf('feed-1')
      )
    )

    expect(result.during).toEqual(Option.some('Feed'))
    expect(result.after).toEqual(Option.none())
    expect(result.emitted).toHaveLength(1)
    expect(result.emitted[0]).toMatchObject({
      _tag: 'SucceededOpenChannel',
      channelState: DXLinkChannelState.REQUESTED,
    })
  })

  test('the live side opens its channel on the client of the session', async () => {
    const session = Layer.succeed(DxLinkClient, new DXLinkWebSocketClient())
    const result = await run(
      connected(
        (channel, emit) => Effect.provide(connect(channel, emit), session),
        subscriptionsChannel('feed-session'),
        handleTagOf('feed-session'),
        handleTagOf('feed-session')
      )
    )

    expect(result.during).toEqual(Option.some('Feed'))
    expect(result.after).toEqual(Option.none())
    expect(result.emitted.map((message) => message._tag)).toEqual(['SucceededOpenChannel'])
  })

  test('a chart channel holds its handle while connected and releases it with the scope', async () => {
    const result = await run(
      connected(
        connectWith(unconnectedClient),
        chartChannel('chart-1'),
        handleTagOf('chart-1'),
        handleTagOf('chart-1')
      )
    )

    expect(result.during).toEqual(Option.some('Candles'))
    expect(result.after).toEqual(Option.none())
    expect(result.emitted.map((message) => message._tag)).toEqual(['SucceededOpenChannel'])
  })

  test('a failed open is emitted as a Message and leaves nothing behind', async () => {
    const subscriptions = await run(
      connected(
        connectWith(noClient),
        subscriptionsChannel('feed-2'),
        handleTagOf('feed-2'),
        Effect.void
      )
    )
    const chart = await run(
      connected(connectWith(noClient), chartChannel('chart-3'), handleTagOf('chart-3'), Effect.void)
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

  test('what the channel reports while connected is emitted after the open result', async () => {
    const result = await run(
      connected(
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
})

describe('coalesce', () => {
  test('keeps the latest complete candle series for each consecutive generation', () => {
    const first = { _tag: 'Candles', generation: 1, candles: candleSeries(2) } as const
    const removal = { ...first, candles: candleSeries(1) }
    const next = { ...first, generation: 2, candles: [] }
    expect(coalesce([first, removal, next])).toEqual([removal, next])
  })

  test('merges runs of event signals and keeps other signals in order', () => {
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
  test('closes the object it built when wiring it throws', async () => {
    const calls = { closed: 0 }
    const outcome = await Effect.runPromise(
      Effect.flip(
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
    )

    expect(outcome).toBe('listener refused')
    expect(calls.closed).toBe(1)
  })

  test('reports the wiring failure even when closing throws as well', async () => {
    const outcome = await Effect.runPromise(
      Effect.flip(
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
    )

    expect(outcome).toBe('listener refused')
  })

  test('has nothing to close when the object could not be built', async () => {
    const calls = { closed: 0 }
    const outcome = await Effect.runPromise(
      Effect.flip(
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
    )

    expect(outcome).toBe('no client')
    expect(calls.closed).toBe(0)
  })

  test('returns what the wiring made and leaves the object open', async () => {
    const calls = { closed: 0 }
    const wired = await Effect.runPromise(
      acquireWired(
        () => 'live',
        (live) => `${live} and wired`,
        () => {
          calls.closed += 1
        }
      )
    )

    expect(wired).toBe('live and wired')
    expect(calls.closed).toBe(0)
  })
})
