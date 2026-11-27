import { UiStruct } from '@effect/ui'
import { Option } from 'effect'

import { DXLinkChannelState } from '@dxfeed/dxlink-api'
import type { ChannelProps } from '@dxfeed/dxlink-console-foldkit-core'

import { DomConfigCodec } from '../codec'
import type { Book, Config } from '../domain'
import { DomChannelMessage } from './message'
import type { DomChannelModel } from './model'
import { initDomChannel, modifyOpened, openedWith } from './update'

/*
 * Channels in each state of their life, for the stories and scenes of the DOM channel.
 */

export const config: Config.DomConfig = {
  symbol: 'AAPL',
  source: 'ntv, glbx',
  feed: '',
  space: '',
}

export const props: ChannelProps = { channelId: '7', config: DomConfigCodec.encode(config) }

export const applied: Config.AppliedConfig = {
  maybeAggregationPeriod: Option.some(1),
  maybeDepthLimit: Option.some(10),
  dataFormat: 'FULL',
  orderFields: ['price', 'size'],
}

export const succeededOpen = DomChannelMessage.SucceededOpenDomChannel({
  protocolChannelId: 3,
  parameters: { symbol: 'AAPL', sources: 'ntv, glbx' },
  channelState: DXLinkChannelState.OPENED,
  applied,
})

export const openingModel: DomChannelModel = initDomChannel(props)

export const openedModel: DomChannelModel = UiStruct.evolve(openingModel, {
  lifecycle: openedWith(succeededOpen),
})

export const withSnapshot = (model: DomChannelModel, snapshot: Book.DomSnapshot): DomChannelModel =>
  UiStruct.evolve(model, {
    lifecycle: modifyOpened((opened) =>
      UiStruct.evolve(opened, { maybeSnapshot: Option.some(snapshot) })
    ),
  })

export const failure = { type: 'UNKNOWN', message: 'boom', time: '10:00' }
