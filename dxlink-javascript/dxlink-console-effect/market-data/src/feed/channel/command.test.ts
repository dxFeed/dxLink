import { Clipboard } from '@effect/platform-browser'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, MutableRef } from 'effect'

import { DXLinkFeed, DXLinkWebSocketClient, FeedContract } from '@dxfeed/dxlink-api'

import { Candles, Feed } from '../domain'
import { FeedHandles } from '../live/service'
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

/** A real feed on a client that is not connected: it queues what it is asked for. */
const putFeed = Effect.fnUntraced(function* (channelId: string) {
  const handles = yield* FeedHandles
  const client = new DXLinkWebSocketClient()
  const feed = new DXLinkFeed(client, FeedContract.AUTO)
  yield* handles.put(channelId, { _tag: 'Feed', feed })

  return feed
})

const putCandles = Effect.fnUntraced(function* (channelId: string) {
  const handles = yield* FeedHandles
  const client = new DXLinkWebSocketClient()
  const candles = new Candles.DXLinkCandles(new DXLinkFeed(client, FeedContract.HISTORY))
  const generation = MutableRef.make(0)
  yield* handles.put(channelId, { _tag: 'Candles', candles, generation })

  return { candles, generation }
})

it.layer(feedCommandsLayer.pipe(Layer.provideMerge(FeedHandles.layer)), { buildPerTest: true })(
  'FEED Commands',
  (it) => {
    describe('on a channel with no live handle', () => {
      it.effect('every Command that acts on the feed fails instead of passing silently', () =>
        Effect.gen(function* () {
          const messages = yield* Effect.all([
            AddSubscription.make({ channelId: '1', subscription: quoteAapl }).effect,
            RemoveSubscription.make({ channelId: '1', subscription: quoteAapl }).effect,
            ClearSubscriptions.make({ channelId: '1' }).effect,
            ConfigureFeed.make({ channelId: '1', aggregationPeriod: '', dataFormat: '', rows: [] })
              .effect,
            SetCandleSubscription.make({
              channelId: '1',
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
          yield* putFeed('1')
          const added = yield* AddSubscription.make({ channelId: '1', subscription: quoteAapl })
            .effect
          const removed = yield* RemoveSubscription.make({
            channelId: '1',
            subscription: quoteAapl,
          }).effect
          const cleared = yield* ClearSubscriptions.make({ channelId: '1' }).effect
          const configured = yield* ConfigureFeed.make({
            channelId: '1',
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
            yield* putFeed('1')
            const message = yield* ConfigureFeed.make({
              channelId: '1',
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
          yield* putFeed('1')
          const message = yield* SetCandleSubscription.make({
            channelId: '1',
            generation: 1,
            subscription: { symbol: 'AAPL{=d}', fromTime: 0 },
          }).effect

          assert.strictEqual(message._tag, 'FailedSetCandleSubscription')
          assert.strictEqual(
            message._tag === 'FailedSetCandleSubscription' && message.generation,
            1
          )
        })
      )

      it.effect('once the handle is taken, a later Command finds none', () =>
        Effect.gen(function* () {
          const handles = yield* FeedHandles
          yield* putFeed('1')
          yield* handles.take('1')
          const later = yield* AddSubscription.make({ channelId: '1', subscription: quoteAapl })
            .effect

          assert.strictEqual(later._tag, 'FailedAddSubscription')
          assert.deepStrictEqual(errorOf(later), { type: 'CONSOLE', message: NO_HANDLE })
        })
      )
    })

    describe('on a candle channel', () => {
      it.effect('setting a subscription moves the channel to its generation', () =>
        Effect.gen(function* () {
          const { generation } = yield* putCandles('chart')
          const message = yield* SetCandleSubscription.make({
            channelId: 'chart',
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
          yield* putCandles('chart')
          const refused = yield* AddSubscription.make({
            channelId: 'chart',
            subscription: quoteAapl,
          }).effect

          assert.strictEqual(refused._tag, 'FailedAddSubscription')
        })
      )
    })
  }
)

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
