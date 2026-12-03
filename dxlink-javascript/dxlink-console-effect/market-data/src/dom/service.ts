import { Context, Effect, Layer } from 'effect'

import type { DXLinkDepthOfMarket } from '@dxfeed/dxlink-api'
import { type ChannelHandleSlot, makeChannelHandleSlot } from '@dxfeed/dxlink-console-effect-core'

/**
 * The live DOM channel of one card, while it is connected. The DOM Channel component provides
 * it with `{ local: true }`, together with the Commands that read it, so each card has a slot
 * of its own and a Command acts on the channel of the card that issued it.
 */
export class DomHandle extends Context.Service<DomHandle, ChannelHandleSlot<DXLinkDepthOfMarket>>()(
  '@dxfeed/dxlink-console-effect-market-data/dom/DomHandle'
) {
  static readonly layer = Layer.effect(
    DomHandle,
    Effect.map(makeChannelHandleSlot<DXLinkDepthOfMarket>(), DomHandle.of)
  )
}
