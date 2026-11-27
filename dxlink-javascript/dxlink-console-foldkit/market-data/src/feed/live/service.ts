import { Context, Layer, type MutableRef } from 'effect'

import type { DXLinkFeed, FeedContract } from '@dxfeed/dxlink-api'
import { type ChannelHandles, makeChannelHandles } from '@dxfeed/dxlink-console-foldkit-core'

import type { Candles } from '../domain'

/**
 * The live objects behind one FEED channel card.
 *
 * A subscriptions channel holds its feed; a candle channel holds its aggregator and the
 * generation of the subscription it is serving, which its reports are stamped with.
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
  'dxlink/FeedHandles'
) {
  static readonly layer: Layer.Layer<FeedHandles> = Layer.effect(
    FeedHandles,
    makeChannelHandles<FeedHandle>()
  )
}
