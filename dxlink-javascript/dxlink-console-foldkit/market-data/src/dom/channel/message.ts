import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import { ReportedError } from '@dxfeed/dxlink-console-foldkit-core'

import { Book, Config } from '../domain'
import { ChannelState } from './model'

export const DomChannelMessage = UiSchema.TaggedEnum({
  SucceededOpenDomChannel: {
    protocolChannelId: Schema.Finite,
    parameters: Schema.Record(Schema.String, Schema.String),
    channelState: ChannelState,
    applied: Config.AppliedConfig,
  },
  FailedOpenDomChannel: { error: ReportedError },
  ReceivedSnapshot: { snapshot: Book.DomSnapshot },
  ChangedChannelState: { channelState: ChannelState },
  ChangedAppliedConfig: { applied: Config.AppliedConfig },
  ReportedChannelError: { error: ReportedError },
  FailedConnector: { error: ReportedError },
  ToggledConfiguration: { open: Schema.Boolean },
  UpdatedAcceptAggregationPeriod: { value: Schema.String },
  UpdatedAcceptDepthLimit: { value: Schema.String },
  UpdatedAcceptOrderFields: { value: Schema.String },
  ClickedApplyConfiguration: {},
  SucceededConfigureDomChannel: {},
  FailedConfigureDomChannel: { error: ReportedError },
  ClickedToggleCard: {},
  ClickedCloseCard: {},
  ClickedClearCardErrors: {},
  RequestedOpenCardErrors: {},
  RequestedCloseCardErrors: {},
})
export type DomChannelMessage = typeof DomChannelMessage.Type
