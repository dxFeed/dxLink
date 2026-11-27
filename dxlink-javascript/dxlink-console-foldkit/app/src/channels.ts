import type { ChannelPlugin } from '@dxfeed/dxlink-console-foldkit-core'
import { domChannelPlugin, feedChannelPlugin } from '@dxfeed/dxlink-console-foldkit-market-data'
import { rpcChannelPlugin } from '@dxfeed/dxlink-console-foldkit-rpc'

import type { DescriptorSettings } from './consoleConfig'

/**
 * The channel services the debug console offers.
 *
 * This is the composition site, and the only place that names them all. A console that should
 * not offer market data leaves those plugins out and never imports their code — which is the
 * whole point of the registry, and the reason the console takes its plugins as an argument
 * rather than reaching for them. Each plugin provides its own services.
 *
 * The order here is the order the add-buttons appear in.
 */
export const createAppChannels = (
  descriptors: DescriptorSettings
): ReadonlyArray<ChannelPlugin> => [
  feedChannelPlugin,
  domChannelPlugin,
  rpcChannelPlugin({ descriptorSetUrl: descriptors.url, locked: descriptors.isLocked }),
]
