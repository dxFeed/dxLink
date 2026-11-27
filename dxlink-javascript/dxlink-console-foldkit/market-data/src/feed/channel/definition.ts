import { Html } from '@effect/ui/html'

import { ChannelProps } from '@dxfeed/dxlink-console-foldkit-core'

import { FeedChannelMessage } from './message'
import { FeedChannelModel } from './model'

/** The FEED Channel component's Schemas, which its update and view are typed against. */
export const FeedChannelDef = Html.component({
  name: 'FeedChannel',
  props: ChannelProps,
  model: FeedChannelModel,
  message: FeedChannelMessage,
})
