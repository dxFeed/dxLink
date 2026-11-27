import { defineChannelPlugin } from '@dxfeed/dxlink-console-foldkit-core'

import { DOM_ICON_PATH, DOM_LABEL, DomChannel } from './channel'
import { DomRequest } from './request'

/** The DOM service: a price-level ladder for one symbol. */
export const domChannelPlugin = defineChannelPlugin({
  kind: 'dom',
  label: DOM_LABEL,
  iconPath: DOM_ICON_PATH,
  dialogTitle: 'New DOM channel',
  Request: DomRequest,
  Channel: DomChannel,
})
