import { assert, describe, expect, it } from '@effect/vitest'
import { Effect, Exit, Layer, Option, Scope } from 'effect'
import { TestClock } from 'effect/testing'

import { DXLinkChannelState, DXLinkWebSocketClient } from '@dxfeed/dxlink-api'
import { DxLinkClient } from '@dxfeed/dxlink-console-effect-core'

import { candleSeries } from './candles.fixture'
import { Feed } from '../domain'
import { FeedHandle } from '../live/service'
import {
  type FeedSignal,
  type PendingSignal,
  acquireWired,
  coalesce,
  connect,
  connectWith,
  makeFeedBuffer,
  mergeSignal,
  pump,
} from './connect'
import { FeedChannelMessage } from './message'

const subscriptionsChannel: Feed.FeedConfig = { view: 'Subscriptions', feed: '', space: '' }

const chartChannel: Feed.FeedConfig = { view: 'Chart', feed: '', space: '' }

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
  ) => Effect.Effect<void, never, Scope.Scope | FeedHandle>,
  channel: Channel,
  whileConnected: Effect.Effect<During, never, FeedHandle>,
  afterRelease: Effect.Effect<After, never, FeedHandle>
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

/** What the card's slot holds: the kind of live object in it, if any. */
const handleTag = Effect.gen(function* () {
  const slot = yield* FeedHandle
  const maybeHandle = yield* slot.get

  return Option.map(maybeHandle, (handle) => handle._tag)
})

it.layer(FeedHandle.layer, { buildPerTest: true })('connect', (it) => {
  it.effect(
    'a subscriptions channel holds its feed while connected and releases it with the scope',
    () =>
      Effect.gen(function* () {
        const result = yield* connected(
          connectWith(unconnectedClient),
          subscriptionsChannel,
          handleTag,
          handleTag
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
        { maybeConfig: Option.some(subscriptionsChannel) },
        handleTag,
        handleTag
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
        { maybeConfig: Option.none() },
        handleTag,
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
        chartChannel,
        handleTag,
        handleTag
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
        subscriptionsChannel,
        handleTag,
        Effect.void
      )
      const chart = yield* connected(connectWith(noClient), chartChannel, handleTag, Effect.void)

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
        subscriptionsChannel,
        Effect.gen(function* () {
          const slot = yield* FeedHandle
          const maybeHandle = yield* slot.get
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

describe('mergeSignal', () => {
  const quote = (eventSymbol: string, bidPrice: number) => ({
    eventType: 'Quote',
    eventSymbol,
    bidPrice,
  })
  const trade = (eventSymbol: string, price: number) => ({ eventType: 'Trade', eventSymbol, price })
  const events = (...batch: ReadonlyArray<Record<string, string | number>>): FeedSignal => ({
    _tag: 'Events',
    events: batch,
  })
  const opened: FeedSignal = { _tag: 'State', state: DXLinkChannelState.OPENED }
  const failed: FeedSignal = { _tag: 'Error', type: 'BAD_ACTION', message: 'no' }

  it('a burst that updates the same rows waits as one event per row, the latest, in arrival order', () => {
    const pending: Array<PendingSignal> = []
    for (let tick = 0; tick < 1000; tick++) {
      mergeSignal(pending, events(quote('AAPL', tick), trade('AAPL', tick)))
      mergeSignal(pending, events(quote('MSFT', tick)))
    }

    expect(pending).toHaveLength(1)
    expect(pending[0]?._tag === 'Events' && pending[0].byRow.size).toBe(3)
    expect(
      coalesce([events(quote('AAPL', 1), trade('AAPL', 1)), events(quote('AAPL', 2))])
    ).toEqual([events(quote('AAPL', 2), trade('AAPL', 1))])
  })

  it('an event with a source is a row of its own beside the same symbol without one', () => {
    const order = (source: string, size: number) => ({
      eventType: 'Order',
      eventSymbol: 'AAPL',
      source,
      size,
    })

    expect(coalesce([events(order('NTV', 1), order('DEX', 2), order('NTV', 3))])).toEqual([
      events(order('NTV', 3), order('DEX', 2)),
    ])
  })

  it('state changes and errors keep their order, and events do not cross them', () => {
    expect(
      coalesce([
        events(quote('AAPL', 1)),
        opened,
        events(quote('AAPL', 2)),
        failed,
        events(quote('AAPL', 3)),
        events(quote('AAPL', 4)),
        failed,
      ])
    ).toEqual([
      events(quote('AAPL', 1)),
      opened,
      events(quote('AAPL', 2)),
      failed,
      events(quote('AAPL', 4)),
      failed,
    ])
  })

  it('the table a coalesced batch builds is the table the whole batch would build', () => {
    const batch = Array.from({ length: 300 }, (_, index) =>
      index % 3 === 0 ? trade(`S${index % 7}`, index) : quote(`S${index % 11}`, index)
    )
    const signals = batch.map((event) => events(event))
    const kept = coalesce(signals).flatMap((signal) =>
      signal._tag === 'Events' ? signal.events.map(Feed.toFeedEvent) : []
    )
    const table = Feed.upsertEvents({}, batch.map(Feed.toFeedEvent))

    expect(kept.length).toBeLessThan(batch.length)
    expect(Feed.upsertEvents({}, kept)).toEqual(table)
    expect(Object.keys(Feed.upsertEvents({}, kept))).toEqual(Object.keys(table))
    expect(Object.keys(Feed.upsertEvents({}, kept)['Quote'] ?? {})).toEqual(
      Object.keys(table['Quote'] ?? {})
    )
  })
})

describe('pump', () => {
  it.effect('a burst within one window is one Message with the latest event of each row', () =>
    Effect.gen(function* () {
      const emitted: Array<FeedChannelMessage> = []

      yield* Effect.scoped(
        Effect.gen(function* () {
          const signals = yield* makeFeedBuffer
          yield* Effect.forkScoped(
            pump(signals, (message) => {
              emitted.push(message)
            })
          )
          yield* Effect.sync(() => {
            for (let tick = 0; tick < 500; tick++) {
              signals.offer({
                _tag: 'Events',
                events: [{ eventType: 'Quote', eventSymbol: 'AAPL', bidPrice: tick }],
              })
            }
            signals.offer({ _tag: 'Error', type: 'BAD_ACTION', message: 'no' })
          })
          yield* flush
        })
      )

      expect(emitted).toEqual([
        FeedChannelMessage.ReceivedEvents({
          events: [{ eventType: 'Quote', eventSymbol: 'AAPL', bidPrice: 499 }],
        }),
        {
          _tag: 'ReportedChannelError',
          error: { type: 'BAD_ACTION', message: 'no', time: expect.any(String) },
        },
      ])
    })
  )

  it.effect('nothing after the protocol closed the channel is emitted', () =>
    Effect.gen(function* () {
      const emitted: Array<FeedChannelMessage> = []

      yield* Effect.scoped(
        Effect.gen(function* () {
          const signals = yield* makeFeedBuffer
          yield* Effect.forkScoped(
            pump(signals, (message) => {
              emitted.push(message)
            })
          )
          yield* Effect.sync(() => {
            signals.offer({ _tag: 'State', state: DXLinkChannelState.CLOSED })
            signals.offer({
              _tag: 'Events',
              events: [{ eventType: 'Quote', eventSymbol: 'AAPL', bidPrice: 1 }],
            })
          })
          yield* flush
        })
      )

      expect(emitted).toEqual([
        FeedChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.CLOSED }),
      ])
    })
  )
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
