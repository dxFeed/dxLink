import { Option } from 'effect'

import type { ChannelStatus, ChannelSummary } from '@dxfeed/dxlink-console-effect-core'

import { type FeedChannelModel, Lifecycle, type OpenedChannel } from './model'

const statusOf = (lifecycle: Lifecycle): ChannelStatus =>
  Lifecycle.match(lifecycle, {
    Opening: (): ChannelStatus => ({ label: 'opening', tone: 'Warning' }),
    Opened: ({ link }): ChannelStatus =>
      link === 'Ready'
        ? { label: 'opened', tone: 'Success' }
        : { label: 'opening', tone: 'Warning' },
    FailedToOpen: (): ChannelStatus => ({ label: 'failed', tone: 'Danger' }),
    Closed: (): ChannelStatus => ({ label: 'closed', tone: 'Neutral' }),
  })

/** The protocol identity of the channel, which it has once opened and keeps when closed. */
const maybeOpenedChannel = (lifecycle: Lifecycle): Option.Option<OpenedChannel> =>
  Lifecycle.match(lifecycle, {
    Opening: (): Option.Option<OpenedChannel> => Option.none(),
    Opened: ({ channel }) => Option.some(channel),
    FailedToOpen: (): Option.Option<OpenedChannel> => Option.none(),
    Closed: ({ maybeChannel }) => maybeChannel,
  })

/** The facts of a FEED card's header. */
export const summarize = (model: FeedChannelModel): ChannelSummary => {
  const maybeChannel = maybeOpenedChannel(model.lifecycle)

  return {
    subtitle: Option.match(model.maybeConfig, {
      onNone: () => 'Feed · —',
      onSome: (config) =>
        config.view === 'Chart' ? 'Feed · candle chart' : 'Feed · subscriptions',
    }),
    maybeStatus: Option.some(statusOf(model.lifecycle)),
    maybeChannelId: Option.map(maybeChannel, (channel) => channel.protocolChannelId),
    parameters: Option.match(maybeChannel, {
      onNone: () => ({}),
      onSome: (channel) => channel.parameters,
    }),
    errors: model.errorLog.errors,
  }
}
