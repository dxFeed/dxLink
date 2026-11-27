import { defineChannelPlugin } from '@dxfeed/dxlink-console-foldkit-core'

import { FeedChannel } from './channel'
import { FeedRequest } from './request'
import { ICON_FEED } from './viewKit'

/** The FEED service: subscribe to symbols and watch events arrive, or chart candles. */
export const feedChannelPlugin = defineChannelPlugin({
  kind: 'feed',
  label: 'Feed',
  iconPath: ICON_FEED,
  dialogTitle: 'New Feed channel',
  Request: FeedRequest,
  Channel: FeedChannel,
})
