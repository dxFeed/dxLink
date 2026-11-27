import type { Html } from '@effect/ui/html'
import { Option } from 'effect'

import { Kit } from '@dxfeed/dxlink-console-foldkit-core'

import type { Feed } from '../domain'
import { SegmentedRadioGroup } from '../viewKit'
import { FeedRequestMessage } from './message'
import type { FeedRequestModel } from './model'

const FEED_VIEWS: ReadonlyArray<Feed.FeedView> = ['Subscriptions', 'Chart']

const FEED_VIEW_LABELS: Readonly<Record<Feed.FeedView, string>> = {
  Subscriptions: 'Subscriptions',
  Chart: 'Candle chart',
}

const HELPER_TEXT = 'Optional — leave empty to omit from the request.'

/** Feed channel request form: which view to open, and the optional feed parameters. */
export const FeedRequestView = (h: Html.H<FeedRequestMessage>, model: FeedRequestModel) =>
  Kit.RequestForm(h, {
    onOpen: Option.some(FeedRequestMessage.ClickedOpenChannel()),
    onCancel: FeedRequestMessage.ClickedCancel(),
    children: [
      h.div.class('flex flex-col gap-5 pt-1').children(
        h.div.class('flex flex-col gap-2').children(
          h.span.class('text-sm font-semibold').children('View'),
          h.div.children(
            SegmentedRadioGroup(h, {
              key: 'view',
              label: 'View',
              options: FEED_VIEWS,
              labels: FEED_VIEW_LABELS,
              value: model.view,
              onPicked: (view) => FeedRequestMessage.PickedView({ view }),
            })
          )
        ),
        Kit.Accordion(h, {
          id: h.id('feed-section'),
          title: 'Feed',
          open: model.isFeedSectionOpen,
          onToggle: (open) => FeedRequestMessage.ToggledFeedSection({ open }),
          children: [
            h.div.class('flex flex-col gap-5').children(
              Kit.TextField(h, {
                id: h.id('feed'),
                label: 'Feed qualification',
                value: model.feed,
                onInput: (value) => FeedRequestMessage.UpdatedFeed({ value }),
                helperText: HELPER_TEXT,
              }),
              Kit.TextField(h, {
                id: h.id('space'),
                label: 'Feed space',
                value: model.space,
                onInput: (value) => FeedRequestMessage.UpdatedSpace({ value }),
                helperText: HELPER_TEXT,
              })
            ),
          ],
        })
      ),
    ],
  })
