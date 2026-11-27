import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import { DXLinkChannelState } from '@dxfeed/dxlink-api'
import { ChannelCard, ErrorLog } from '@dxfeed/dxlink-console-foldkit-core'

import { Candle } from '../domain/candles'
import { Feed } from '../domain'

export const ChannelState = Schema.Enum(DXLinkChannelState)

/** The configuration the server reports back, which may differ from the one requested. */
export const AppliedConfig = Schema.Struct({
  /** `None` while the server has not defined one. */
  maybeAggregationPeriod: Schema.Option(Schema.Finite),
  dataFormat: Schema.String,
  /** Negotiated field order per event type. */
  eventFields: Schema.Record(Schema.String, Schema.Array(Schema.String)),
})
export type AppliedConfig = typeof AppliedConfig.Type

/**
 * The subscription form, as typed. The event type and the order source are free text with
 * suggestions, each with whether its list of suggestions is open.
 */
export const SubscriptionForm = Schema.Struct({
  kind: Feed.SubscriptionKind,
  type: Schema.String,
  isTypeOpen: Schema.Boolean,
  symbol: Schema.String,
  source: Schema.String,
  isSourceOpen: Schema.Boolean,
  fromTime: Schema.String,
})
export type SubscriptionForm = typeof SubscriptionForm.Type

export const DataFormatChoice = Schema.Literals(['', 'FULL', 'COMPACT'])
export type DataFormatChoice = typeof DataFormatChoice.Type

/**
 * One row of the accept-event-fields editor, as typed. `id` is its identity in the keyed list
 * and names its event-type field.
 */
export const ConfigurationRow = Schema.Struct({
  id: Schema.Finite,
  type: Schema.String,
  isTypeOpen: Schema.Boolean,
  fields: Schema.String,
})
export type ConfigurationRow = typeof ConfigurationRow.Type

/** The requested configuration, as typed. Empty values mean "server default". */
export const ConfigurationForm = Schema.Struct({
  aggregationPeriod: Schema.String,
  dataFormat: DataFormatChoice,
  /** Whether the list that chooses `dataFormat` is open. */
  isDataFormatOpen: Schema.Boolean,
  rows: Schema.Array(ConfigurationRow),
  nextRowId: Schema.Finite,
})
export type ConfigurationForm = typeof ConfigurationForm.Type

/**
 * The events table. While paused it shows `frozen`, the rows as they were at the moment of
 * pausing, and the feed keeps filling `events` underneath for the moment it resumes.
 */
export const EventsTable = UiSchema.TaggedEnum({
  Live: { events: Feed.EventsByType },
  Paused: { frozen: Feed.EventsByType, events: Feed.EventsByType },
})
export type EventsTable = typeof EventsTable.Type

export const SubscriptionsState = Schema.Struct({
  form: SubscriptionForm,
  configuration: ConfigurationForm,
  /** The subscriptions the feed accepted, in the order they were added. */
  subscriptions: Schema.Array(Feed.FeedSubscription),
  /** Whether the configuration section is expanded. */
  isConfigurationOpen: Schema.Boolean,
  applied: AppliedConfig,
  table: EventsTable,
  /** The selected event-type tab; `None` follows the first type received. */
  maybeActiveType: Schema.Option(Schema.String),
})
export type SubscriptionsState = typeof SubscriptionsState.Type

export const CandleSubscription = Schema.Struct({
  symbol: Schema.String,
  fromTime: Schema.Finite,
})
export type CandleSubscription = typeof CandleSubscription.Type

/**
 * The candle subscription the chart is drawing.
 *
 * `generation` is its identity: what the live channel reports is stamped with the generation
 * it was produced under, so a report from an earlier subscription is told apart from one of
 * this subscription even when both name the same symbol.
 */
export const ActiveCandleSubscription = Schema.Struct({
  generation: Schema.Finite,
  subscription: CandleSubscription,
  candles: Schema.Array(Candle),
})
export type ActiveCandleSubscription = typeof ActiveCandleSubscription.Type

export const ChartState = Schema.Struct({
  symbol: Schema.String,
  fromTime: Schema.String,
  /** The generation of the latest subscription submitted; `0` before the first. */
  lastGeneration: Schema.Finite,
  maybeActive: Schema.Option(ActiveCandleSubscription),
  maybeChartError: Schema.Option(Schema.String),
})
export type ChartState = typeof ChartState.Type

export const View = UiSchema.TaggedEnum({
  Subscriptions: { state: SubscriptionsState },
  Chart: { state: ChartState },
})
export type View = typeof View.Type

/** What identifies an opened channel in the protocol, kept after it is closed. */
export const OpenedChannel = Schema.Struct({
  protocolChannelId: Schema.Finite,
  /** Parameters the channel was actually opened with. */
  parameters: Schema.Record(Schema.String, Schema.String),
})
export type OpenedChannel = typeof OpenedChannel.Type

/**
 * Whether the server has an opened channel ready. A channel is requested again by its client
 * after a reconnect, so an opened channel moves between the two.
 */
export const ChannelLink = Schema.Literals(['Requested', 'Ready'])
export type ChannelLink = typeof ChannelLink.Type

/**
 * Where a channel is in its life.
 *
 * Only `Opened` has a live feed behind it, so only `Opened` accepts input; `FailedToOpen`
 * and `Closed` are terminal. A channel closed before it was opened has no protocol identity.
 */
export const Lifecycle = UiSchema.TaggedEnum({
  Opening: {},
  Opened: { channel: OpenedChannel, link: ChannelLink },
  FailedToOpen: {},
  Closed: { maybeChannel: Schema.Option(OpenedChannel) },
})
export type Lifecycle = typeof Lifecycle.Type

export const FeedChannelModel = Schema.Struct({
  /**
   * The id of the channel's card — the address of its live feed. The card is keyed by it, so
   * it never changes for one channel.
   */
  channelId: Schema.String,
  /** Feed qualification the channel is opened with; empty when the request named none. */
  feed: Schema.String,
  /** Feed space the channel is opened with; empty when the request named none. */
  space: Schema.String,
  lifecycle: Lifecycle,
  card: ChannelCard,
  errorLog: ErrorLog,
  view: View,
})
export type FeedChannelModel = typeof FeedChannelModel.Type
