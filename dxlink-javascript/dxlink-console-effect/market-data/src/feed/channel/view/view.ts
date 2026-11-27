import type { Html } from '@effect/ui/html'

import { Kit } from '@dxfeed/dxlink-console-effect-core'

import { ICON_FEED } from '../../viewKit'
import { FeedChannelDef } from '../definition'
import { FeedChannelMessage } from '../message'
import { type FeedChannelModel, Lifecycle, View } from '../model'
import { summarize } from '../summary'
import { ChartView } from './chart'
import { EventsSection, SubscriptionsView } from './subscriptions'

type H = Html.H<FeedChannelMessage>

/** What a closed channel leaves to read: the events it received, and no form to act on. */
const ClosedView = (h: H, model: FeedChannelModel) =>
  h.div.class('flex flex-col gap-4').children(
    Kit.Notice(h, 'The channel is closed and accepts no further input.', 'Neutral'),
    View.match(model.view, {
      Subscriptions: ({ state }) => EventsSection(h, state),
      Chart: () => null,
    })
  )

/** The body of a FEED card. The forms that act on the channel exist only while it is opened. */
const FeedChannelBody = (h: H, model: FeedChannelModel) =>
  Lifecycle.match(model.lifecycle, {
    Opening: () => Kit.Notice(h, 'Opening the channel…', 'Neutral'),
    Opened: () =>
      View.match(model.view, {
        Subscriptions: ({ state }) => SubscriptionsView(h, state),
        Chart: ({ state }) => ChartView(h, state),
      }),
    FailedToOpen: () =>
      Kit.Notice(
        h,
        'The channel could not be opened. The reason is in the errors of this channel.',
        'Danger'
      ),
    Closed: () => ClosedView(h, model),
  })

/** A FEED channel's whole card: the header the console's cards share, then the FEED body. */
export const FeedChannelView = FeedChannelDef.view((h, model) =>
  Kit.ChannelCard(h, {
    channelId: h.props.channelId,
    label: 'Feed',
    iconPath: ICON_FEED,
    card: model.card,
    summary: summarize(model),
    onToggle: FeedChannelMessage.ClickedToggleCard(),
    onClose: FeedChannelMessage.ClickedCloseCard(),
    onClearErrors: FeedChannelMessage.ClickedClearCardErrors(),
    onRequestedOpenErrors: FeedChannelMessage.RequestedOpenCardErrors(),
    onRequestedCloseErrors: FeedChannelMessage.RequestedCloseCardErrors(),
    children: [FeedChannelBody(h, model)],
  })
)
