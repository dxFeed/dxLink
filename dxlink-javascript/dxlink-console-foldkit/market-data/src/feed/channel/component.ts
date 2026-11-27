import { Component } from '@effect/ui'
import { Layer, Option } from 'effect'

import { channelLive, isChannelCardOpen } from '@dxfeed/dxlink-console-foldkit-core'

import { FeedHandles } from '../live/service'
import { FeedConfigCodec } from '../request/model'
import { feedCommandsLayer } from './command'
import { connect } from './connect'
import { FeedChannelDef } from './definition'
import { FeedChannelMessage } from './message'
import { initialFeedChannelModel, needsConnection, update } from './update'
import { FeedChannelView } from './view/view'

/**
 * One FEED channel card, requiring its Commands and its handles: a subscriptions view with
 * its events table, or a candle chart. For tests that provide their own Layers.
 */
export const FeedChannelNoDeps = FeedChannelDef.make({
  init: ($) =>
    Option.match(FeedConfigCodec.decode($.props.config), {
      onNone: () => {
        throw new Error(`Feed channel ${$.props.channelId} was opened with an unreadable config`)
      },
      onSome: (config) => initialFeedChannelModel($.props.channelId, config),
    }),
  update,
  subscriptions: ({ model, props }) => [
    isChannelCardOpen(model.card) &&
      needsConnection(model.lifecycle) &&
      channelLive({
        channelId: props.channelId,
        channel: model,
        connect,
        onDefect: (error) => FeedChannelMessage.FailedConnector({ error }),
      }),
  ],
  view: FeedChannelView,
})

/** One FEED channel card, with its Commands and the handles of the session's FEED channels. */
export const FeedChannel = FeedChannelNoDeps.pipe(
  Component.provide(feedCommandsLayer.pipe(Layer.provideMerge(FeedHandles.layer)))
)
