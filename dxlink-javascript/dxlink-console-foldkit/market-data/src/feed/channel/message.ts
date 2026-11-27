import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import { ReportedError } from '@dxfeed/dxlink-console-foldkit-core'

import { Candle } from '../domain/candles'
import { Feed } from '../domain'
import { AppliedConfig, ChannelState, DataFormatChoice } from './model'

export const FeedChannelMessage = UiSchema.TaggedEnum({
  SucceededOpenChannel: {
    channelState: ChannelState,
    protocolChannelId: Schema.Finite,
    parameters: Schema.Record(Schema.String, Schema.String),
  },
  FailedOpenChannel: { error: ReportedError },
  ChangedChannelState: { channelState: ChannelState },
  ReportedChannelError: { error: ReportedError },
  /** The channel's live side failed outright, rather than reporting a failure. */
  FailedConnector: { error: ReportedError },

  ClickedToggleCard: {},
  ClickedCloseCard: {},
  ClickedClearCardErrors: {},
  RequestedOpenCardErrors: {},
  RequestedCloseCardErrors: {},

  PickedSubscriptionKind: { kind: Feed.SubscriptionKind },
  UpdatedSubscriptionType: { value: Schema.String },
  RequestedOpenSubscriptionTypeCombobox: {},
  RequestedCloseSubscriptionTypeCombobox: {},
  UpdatedSubscriptionSymbol: { value: Schema.String },
  UpdatedSubscriptionSource: { value: Schema.String },
  RequestedOpenSubscriptionSourceCombobox: {},
  RequestedCloseSubscriptionSourceCombobox: {},
  UpdatedSubscriptionFromTime: { value: Schema.String },
  SubmittedSubscription: {},
  ClickedRemoveSubscription: { key: Schema.String },
  ClickedClearSubscriptions: {},
  SucceededAddSubscription: { subscription: Feed.FeedSubscription },
  FailedAddSubscription: { error: ReportedError },
  SucceededRemoveSubscription: { key: Schema.String },
  FailedRemoveSubscription: { error: ReportedError },
  SucceededClearSubscriptions: {},
  FailedClearSubscriptions: { error: ReportedError },

  ToggledConfiguration: { open: Schema.Boolean },
  UpdatedAggregationPeriod: { value: Schema.String },
  RequestedOpenDataFormatSelect: {},
  RequestedCloseDataFormatSelect: {},
  PickedDataFormatSelectChoice: { dataFormat: DataFormatChoice },
  UpdatedFieldRowType: { rowId: Schema.Finite, value: Schema.String },
  RequestedOpenFieldRowTypeCombobox: { rowId: Schema.Finite },
  RequestedCloseFieldRowTypeCombobox: { rowId: Schema.Finite },
  UpdatedFieldRowFields: { rowId: Schema.Finite, value: Schema.String },
  ClickedRemoveFieldRow: { rowId: Schema.Finite },
  ClickedAddFieldRow: {},
  ClickedApplyConfiguration: {},
  SucceededConfigureFeed: {},
  FailedConfigureFeed: { error: ReportedError },
  ChangedAppliedConfig: { applied: AppliedConfig },

  ReceivedEvents: { events: Schema.Array(Feed.FeedEvent) },
  SelectedEventTypeTab: { type: Schema.String },
  ClickedTogglePause: {},
  ClickedClearEvents: {},
  ClickedCopyEvents: {},
  SucceededCopyEvents: {},
  FailedCopyEvents: { error: ReportedError },

  UpdatedCandleSymbol: { value: Schema.String },
  UpdatedCandleFromTime: { value: Schema.String },
  SubmittedCandleSubscription: {},
  SucceededSetCandleSubscription: { generation: Schema.Finite },
  FailedSetCandleSubscription: { generation: Schema.Finite, error: ReportedError },
  /** `generation` names the candle subscription the report was produced under. */
  ReceivedCandles: { generation: Schema.Finite, candles: Schema.Array(Candle) },
  FailedDrawCandles: { generation: Schema.Finite, reason: Schema.String },
})
export type FeedChannelMessage = typeof FeedChannelMessage.Type
