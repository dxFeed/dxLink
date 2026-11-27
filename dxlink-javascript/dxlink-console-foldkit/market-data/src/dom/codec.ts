import { makeChannelConfig } from '@dxfeed/dxlink-console-foldkit-core'

import { Config } from './domain'

/** How a DOM channel's config crosses from its Request to its Channel, as JSON. */
export const DomConfigCodec = makeChannelConfig(Config.DomConfig)
