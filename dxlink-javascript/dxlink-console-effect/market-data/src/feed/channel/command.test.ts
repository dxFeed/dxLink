import { Clipboard } from '@effect/platform-browser'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, MutableRef } from 'effect'

import { DXLinkFeed, DXLinkWebSocketClient, FeedContract } from '@dxfeed/dxlink-api'

import { Candles, Feed } from '../domain'
import { FeedHandle } from '../live/service'
import {
  AddSubscription,
  ClearSubscriptions,
  ConfigureFeed,
  CopyEvents,
  RemoveSubscription,
  SetCandleSubscription,
  feedCommandsLayer,
} from './command'
import { FeedChannelMessage } from './message'

const quoteAapl = Feed.FeedSubscription.Regular({ type: 'Quote', symbol: 'AAPL' })

const NO_HANDLE = 'The channel has no live feed behind it'

const errorOf = (message: FeedChannelMessage) =>
  'error' in message ? { type: message.error.type, message: message.error.message } : undefined

/** What one card provides: its slot, and the Commands that read it. */
const cardLayer = feedCommandsLayer.pipe(Layer.provideMerge(FeedHandle.layer))

/** A real feed on a client that is not connected: it queues what it is asked for. */
const putFeed = Effect.fnUntraced(function* () {
  const slot = yield* FeedHandle
  const client = new DXLinkWebSocketClient()
  const feed = new DXLinkFeed(client, FeedContract.AUTO)
  yield* slot.set({ _tag: 'Feed', feed })

  return feed
})

const putCandles = Effect.fnUntraced(function* () {
  const slot = yield* FeedHandle
  const client = new DXLinkWebSocketClient()
  const candles = new Candles.DXLinkCandles(new DXLinkFeed(client, FeedContract.HISTORY))
  const generation = MutableRef.make(0)
  yield* slot.set({ _tag: 'Candles', candles, generation })

  return { candles, generation }
})

it.layer(cardLayer, { buildPerTest: true })('FEED Commands', (it) => {
  describe('on a channel with no live handle', () => {
    it.effect('every Command that acts on the feed fails instead of passing silently', () =>
      Effect.gen(function* () {
        const messages = yield* Effect.all([
          AddSubscription.make({ subscription: quoteAapl }).effect,
          RemoveSubscription.make({ subscription: quoteAapl }).effect,
          ClearSubscriptions.make().effect,
          ConfigureFeed.make({ aggregationPeriod: '', dataFormat: '', rows: [] }).effect,
          SetCandleSubscription.make({
            generation: 4,
            subscription: { symbol: 'AAPL{=d}', fromTime: 0 },
          }).effect,
        ])

        assert.deepStrictEqual(
          messages.map((message) => message._tag),
          [
            'FailedAddSubscription',
            'FailedRemoveSubscription',
            'FailedClearSubscriptions',
            'FailedConfigureFeed',
            'FailedSetCandleSubscription',
          ]
        )
        assert.deepStrictEqual(errorOf(messages[0]), { type: 'CONSOLE', message: NO_HANDLE })
        assert.deepStrictEqual(errorOf(messages[4]), { type: 'CONSOLE', message: NO_HANDLE })
        assert.strictEqual(
          messages[4]._tag === 'FailedSetCandleSubscription' && messages[4].generation,
          4
        )
      })
    )
  })

  describe('on a subscriptions feed', () => {
    it.effect('report what the feed was asked for', () =>
      Effect.gen(function* () {
        yield* putFeed()
        const added = yield* AddSubscription.make({ subscription: quoteAapl }).effect
        const removed = yield* RemoveSubscription.make({
          subscription: quoteAapl,
        }).effect
        const cleared = yield* ClearSubscriptions.make().effect
        const configured = yield* ConfigureFeed.make({
          aggregationPeriod: '5',
          dataFormat: 'COMPACT',
          rows: [],
        }).effect

        assert.deepStrictEqual(
          added,
          FeedChannelMessage.SucceededAddSubscription({ subscription: quoteAapl })
        )
        assert.deepStrictEqual(
          removed,
          FeedChannelMessage.SucceededRemoveSubscription({ key: 'Quote:AAPL' })
        )
        assert.deepStrictEqual(cleared, FeedChannelMessage.SucceededClearSubscriptions())
        assert.deepStrictEqual(configured, FeedChannelMessage.SucceededConfigureFeed())
      })
    )

    it.effect(
      'an aggregation period that is not a number is a failure, not a NaN on the wire',
      () =>
        Effect.gen(function* () {
          yield* putFeed()
          const message = yield* ConfigureFeed.make({
            aggregationPeriod: 'soon',
            dataFormat: '',
            rows: [],
          }).effect

          assert.strictEqual(message._tag, 'FailedConfigureFeed')
          assert.deepStrictEqual(errorOf(message), {
            type: 'CONSOLE',
            message: 'Aggregation period "soon" is not a number',
          })
        })
    )

    it.effect('a candle subscription is refused', () =>
      Effect.gen(function* () {
        yield* putFeed()
        const message = yield* SetCandleSubscription.make({
          generation: 1,
          subscription: { symbol: 'AAPL{=d}', fromTime: 0 },
        }).effect

        assert.strictEqual(message._tag, 'FailedSetCandleSubscription')
        assert.strictEqual(message._tag === 'FailedSetCandleSubscription' && message.generation, 1)
      })
    )

    it.effect('once the slot is emptied, a later Command finds no feed', () =>
      Effect.gen(function* () {
        const slot = yield* FeedHandle
        yield* putFeed()
        yield* slot.clear
        const later = yield* AddSubscription.make({ subscription: quoteAapl }).effect

        assert.strictEqual(later._tag, 'FailedAddSubscription')
        assert.deepStrictEqual(errorOf(later), { type: 'CONSOLE', message: NO_HANDLE })
      })
    )
  })

  describe('on a candle channel', () => {
    it.effect('setting a subscription moves the channel to its generation', () =>
      Effect.gen(function* () {
        const { generation } = yield* putCandles()
        const message = yield* SetCandleSubscription.make({
          generation: 3,
          subscription: { symbol: 'AAPL{=d}', fromTime: 0 },
        }).effect

        assert.deepStrictEqual(
          message,
          FeedChannelMessage.SucceededSetCandleSubscription({ generation: 3 })
        )
        assert.strictEqual(MutableRef.get(generation), 3)
      })
    )

    it.effect('feed subscriptions are refused', () =>
      Effect.gen(function* () {
        yield* putCandles()
        const refused = yield* AddSubscription.make({
          subscription: quoteAapl,
        }).effect

        assert.strictEqual(refused._tag, 'FailedAddSubscription')
      })
    )
  })
})

describe('two cards', () => {
  it.effect("each card's Commands act on the feed of their own card", () =>
    Effect.gen(function* () {
      const asked = { first: Array<unknown>(), second: Array<unknown>() }
      const feedRecording = (into: Array<unknown>) => {
        const feed = new DXLinkFeed(new DXLinkWebSocketClient(), FeedContract.AUTO)
        feed.addSubscriptions = (subscriptions) => {
          into.push(...(Array.isArray(subscriptions) ? subscriptions : [subscriptions]))
        }

        return feed
      }

      yield* Effect.scoped(
        Effect.gen(function* () {
          // Each card builds its own slot and Commands, as `{ local: true }` does per Channel.
          const firstCard = yield* Layer.build(Layer.fresh(cardLayer))
          const secondCard = yield* Layer.build(Layer.fresh(cardLayer))
          const fill = Effect.fnUntraced(function* (feed: DXLinkFeed<FeedContract.AUTO>) {
            const slot = yield* FeedHandle
            yield* slot.set({ _tag: 'Feed', feed })
          })
          yield* Effect.provide(fill(feedRecording(asked.first)), firstCard)
          yield* Effect.provide(fill(feedRecording(asked.second)), secondCard)

          const tradeMsft = Feed.FeedSubscription.Regular({ type: 'Trade', symbol: 'MSFT' })
          const first = yield* Effect.provide(
            AddSubscription.make({ subscription: quoteAapl }).effect,
            firstCard
          )
          const second = yield* Effect.provide(
            AddSubscription.make({ subscription: tradeMsft }).effect,
            secondCard
          )

          assert.strictEqual(first._tag, 'SucceededAddSubscription')
          assert.strictEqual(second._tag, 'SucceededAddSubscription')
        })
      )

      assert.deepStrictEqual(asked, {
        first: [{ type: 'Quote', symbol: 'AAPL' }],
        second: [{ type: 'Trade', symbol: 'MSFT' }],
      })
    })
  )
})

describe('CopyEvents', () => {
  /** A clipboard that keeps what it is given, or refuses every write with `refusal`. */
  const fakeClipboard = (written: Array<string>, refusal?: Error) =>
    Layer.succeed(
      Clipboard.Clipboard,
      Clipboard.make({
        read: Effect.die('not read'),
        readString: Effect.die('not read'),
        write: () => Effect.die('not written'),
        writeString: (text) =>
          refusal === undefined
            ? Effect.sync(() => {
                written.push(text)
              })
            : Effect.fail(
                new Clipboard.ClipboardError({ message: 'Unable to write', cause: refusal })
              ),
      })
    )

  it.effect('puts the text on the clipboard', () =>
    Effect.gen(function* () {
      const written: Array<string> = []
      const message = yield* CopyEvents.make({ text: '[1]' }).effect.pipe(
        Effect.provide(CopyEvents.layer.pipe(Layer.provide(fakeClipboard(written))))
      )

      assert.deepStrictEqual(message, FeedChannelMessage.SucceededCopyEvents())
      assert.deepStrictEqual(written, ['[1]'])
    })
  )

  it.effect('a refused write is recorded with what the browser said', () =>
    Effect.gen(function* () {
      const message = yield* CopyEvents.make({ text: '[1]' }).effect.pipe(
        Effect.provide(
          CopyEvents.layer.pipe(
            Layer.provide(fakeClipboard([], new Error('Document is not focused')))
          )
        )
      )

      assert.strictEqual(message._tag, 'FailedCopyEvents')
      assert.deepStrictEqual(errorOf(message), {
        type: 'CONSOLE',
        message: 'Could not copy the events: Document is not focused',
      })
    })
  )
})
