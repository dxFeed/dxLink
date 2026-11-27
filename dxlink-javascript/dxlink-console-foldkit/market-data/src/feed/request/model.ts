import { Schema } from 'effect'

import { makeChannelConfig } from '@dxfeed/dxlink-console-foldkit-core'

import { Feed } from '../domain'

/**
 * FEED channel-request parameters — the values entered in the request form. Kept between
 * dialog opens so several channels of the same kind are quick to open.
 */
export const FeedRequestModel = Schema.Struct({
  view: Feed.FeedView,
  feed: Schema.String,
  space: Schema.String,
  /** Whether the section holding the optional feed parameters is expanded. */
  isFeedSectionOpen: Schema.Boolean,
})
export type FeedRequestModel = typeof FeedRequestModel.Type

export const initialFeedRequestModel = (): FeedRequestModel => ({
  view: 'Subscriptions',
  feed: '',
  space: '',
  isFeedSectionOpen: false,
})

/** How a FEED config crosses from the request to the channel. */
export const FeedConfigCodec = makeChannelConfig(Feed.FeedConfig)

/** The config the form describes. Every request can open a channel, so there always is one. */
export const toConfig = (model: FeedRequestModel): Feed.FeedConfig => ({
  view: model.view,
  feed: model.feed.trim(),
  space: model.space.trim(),
})
