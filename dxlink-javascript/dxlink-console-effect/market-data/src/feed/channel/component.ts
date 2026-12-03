import { Component } from 'effect/ui'
import { Layer } from 'effect'

import { channelLive, isChannelCardOpen } from '@dxfeed/dxlink-console-effect-core'

import { FeedHandle } from '../live/service'
import { copyEventsLayer, feedCommandsLayer } from './command'
import { connect } from './connect'
import { FeedChannelDef } from './definition'
import { FeedChannelMessage } from './message'
import { initFeedChannel, needsConnection, update } from './update'
import { FeedChannelView } from './view/view'

/**
 * One FEED channel card, requiring its Commands and its live handle: a subscriptions view with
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
        channel: { maybeConfig: model.maybeConfig },
        connect,
        onDefect: (error) => FeedChannelMessage.FailedConnector({ error }),
      }),
  ],
  view: FeedChannelView,
})

/**
 * One FEED channel card, with its Commands, its live handle and the clipboard its events are
 * copied to. The handle and the Commands that read it are built once per card, so a Command
 * acts on the channel of the card that issued it.
 */
export const FeedChannel = FeedChannelNoDeps.pipe(
  Component.provide(feedCommandsLayer.pipe(Layer.provideMerge(FeedHandle.layer)), {
    local: true,
  }),
  Component.provide(copyEventsLayer)
)
