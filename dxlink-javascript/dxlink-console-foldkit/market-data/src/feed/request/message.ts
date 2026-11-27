import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import { Feed } from '../domain'

export const FeedRequestMessage = UiSchema.TaggedEnum({
  PickedView: { view: Feed.FeedView },
  UpdatedFeed: { value: Schema.String },
  UpdatedSpace: { value: Schema.String },
  ToggledFeedSection: { open: Schema.Boolean },
  ClickedOpenChannel: {},
  ClickedCancel: {},
})
export type FeedRequestMessage = typeof FeedRequestMessage.Type
