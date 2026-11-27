import { Component } from '@effect/ui'
import { Layer } from 'effect'

import { channelLive, isChannelCardOpen } from '@dxfeed/dxlink-console-effect-core'

import { FeedHandles } from '../live/service'
import { copyEventsLayer, feedCommandsLayer } from './command'
import { connect } from './connect'
import { FeedChannelDef } from './definition'
import { FeedChannelMessage } from './message'
import { initFeedChannel, needsConnection, update } from './update'
import { FeedChannelView } from './view/view'

/**
 * One FEED channel card, requiring its Commands and its handles: a subscriptions view with
 * its events table, or a candle chart. For tests that provide their own Layers.
 */
export const FeedChannelNoDeps = FeedChannelDef.make({
  init: ($) => initFeedChannel($.props),
  update,
  subscriptions: ({ model, props }) => [
    isChannelCardOpen(model.card) &&
      needsConnection(model.lifecycle) &&
      channelLive({
        channelId: props.channelId,
        channel: { channelId: props.channelId, maybeConfig: model.maybeConfig },
        connect,
        onDefect: (error) => FeedChannelMessage.FailedConnector({ error }),
      }),
  ],
  view: FeedChannelView,
})

/**
 * One FEED channel card, with its Commands, the handles of the session's FEED channels and
 * the clipboard its events are copied to.
 */
export const FeedChannel = FeedChannelNoDeps.pipe(
  Component.provide(
    Layer.merge(feedCommandsLayer.pipe(Layer.provideMerge(FeedHandles.layer)), copyEventsLayer)
  )
)
