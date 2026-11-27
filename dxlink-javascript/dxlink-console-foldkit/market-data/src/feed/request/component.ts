import { Html } from '@effect/ui/html'

import { ChannelRequestEvents } from '@dxfeed/dxlink-console-foldkit-core'

import { FeedRequestMessage } from './message'
import { FeedConfigCodec, FeedRequestModel, initialFeedRequestModel, toConfig } from './model'
import { FeedRequestView } from './view'

/** The FEED request form in the console's request dialog. */
export const FeedRequest = Html.component({
  name: 'FeedRequest',
  model: FeedRequestModel,
  message: FeedRequestMessage,
  events: ChannelRequestEvents,
}).make({
  init: initialFeedRequestModel,
  update: {
    PickedView: ($, { view }) => $.evolve({ view }),
    UpdatedFeed: ($, { value }) => $.evolve({ feed: value }),
    UpdatedSpace: ($, { value }) => $.evolve({ space: value }),
    ToggledFeedSection: ($, { open }) => $.evolve({ isFeedSectionOpen: open }),
    ClickedOpenChannel: ($) =>
      $.emit(
        ChannelRequestEvents.RequestedOpen({ config: FeedConfigCodec.encode(toConfig($.model)) })
      ),
    ClickedCancel: ($) => $.emit(ChannelRequestEvents.RequestedCancel()),
  },
  view: FeedRequestView,
})
