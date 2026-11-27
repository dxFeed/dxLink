import { Context, Layer } from 'effect'

import type { DXLinkDepthOfMarket } from '@dxfeed/dxlink-api'
import { type ChannelHandles, makeChannelHandles } from '@dxfeed/dxlink-console-foldkit-core'

/** A live DOM channel and the way to stop listening to it. */
export type DomHandle = Readonly<{
  dom: DXLinkDepthOfMarket
  detach: () => void
}>

/**
 * The live DOM channels of a session, keyed by the id of their card. The DOM Channel component
 * provides it, so its live side and its Commands share one instance per session.
 */
export class DomHandles extends Context.Service<DomHandles, ChannelHandles<DomHandle>>()(
  'DomHandles'
) {
  static readonly layer = Layer.effect(DomHandles, makeChannelHandles<DomHandle>())
}
