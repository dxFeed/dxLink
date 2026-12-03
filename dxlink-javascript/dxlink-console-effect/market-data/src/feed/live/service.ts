import { Context, Effect, Layer, type MutableRef } from 'effect'

import type { DXLinkFeed, FeedContract } from '@dxfeed/dxlink-api'
import { type ChannelHandleSlot, makeChannelHandleSlot } from '@dxfeed/dxlink-console-effect-core'

import type { Candles } from '../domain'

/**
 * The live objects behind one FEED channel card.
 *
 * A subscriptions channel holds its feed; a candle channel holds its aggregator and the
 * generation of the subscription it is serving, which its reports are stamped with.
 *
 * NOTE: `generation` is a `MutableRef`, not a `Ref`, because the aggregator's listener reads
 * it synchronously, outside any Effect, at the moment a series is reported: stamping it later,
 * when the batch is flushed, would credit a series of the previous subscription to the next.
 */
export type LiveFeed =
  | Readonly<{ _tag: 'Feed'; feed: DXLinkFeed<FeedContract.AUTO> }>
  | Readonly<{
      _tag: 'Candles'
      candles: Candles.DXLinkCandles
      generation: MutableRef.MutableRef<number>
    }>

/**
 * The live objects of one FEED card, while its channel is connected. The FEED Channel
 * component provides it with `{ local: true }`, together with the Commands that read it, so
 * each card has a slot of its own and a Command acts on the channel of the card that issued
 * it.
 */
export class FeedHandle extends Context.Service<FeedHandle, ChannelHandleSlot<LiveFeed>>()(
  '@dxfeed/dxlink-console-effect-market-data/feed/live/FeedHandle'
) {
  static readonly layer: Layer.Layer<FeedHandle> = Layer.effect(
    FeedHandle,
    Effect.map(makeChannelHandleSlot<LiveFeed>(), FeedHandle.of)
  )
}
