import { Context, Effect, Layer, type MutableRef } from 'effect'

import type { DXLinkFeed, FeedContract } from '@dxfeed/dxlink-api'
import { type ChannelHandles, makeChannelHandles } from '@dxfeed/dxlink-console-effect-core'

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
export type FeedHandle =
  | Readonly<{ _tag: 'Feed'; feed: DXLinkFeed<FeedContract.AUTO> }>
  | Readonly<{
      _tag: 'Candles'
      candles: Candles.DXLinkCandles
      generation: MutableRef.MutableRef<number>
    }>

/**
 * The handles of the connected FEED channels, by the id of their card. The FEED Channel
 * component provides it, so one instance serves every FEED card of a session; a handle is in
 * it exactly while its channel is connected.
 */
export class FeedHandles extends Context.Service<FeedHandles, ChannelHandles<FeedHandle>>()(
  '@dxfeed/dxlink-console-effect-market-data/feed/live/FeedHandles'
) {
  static readonly layer: Layer.Layer<FeedHandles> = Layer.effect(
    FeedHandles,
    Effect.map(makeChannelHandles<FeedHandle>(), FeedHandles.of)
  )
}
