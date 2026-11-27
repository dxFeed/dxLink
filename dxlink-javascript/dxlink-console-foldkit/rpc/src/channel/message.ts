import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import { ReportedError } from '@dxfeed/dxlink-console-foldkit-core'

import { StampedJson } from './model'

export const RpcChannelMessage = UiSchema.TaggedEnum({
  SucceededOpenCall: { sent: StampedJson },
  FailedOpenCall: { error: ReportedError },
  ReceivedResponses: { responses: Schema.Array(StampedJson) },
  EndedCall: {},
  FailedCall: { error: ReportedError },
  /** The live side itself broke, rather than the call reporting a failure. */
  FailedChannelConnector: { error: ReportedError },
  UpdatedSendJson: { value: Schema.String },
  SucceededValidateSendRequest: {
    json: Schema.String,
    /** What is wrong with the request, or `None` when it fits the method's input message. */
    maybeError: Schema.Option(Schema.String),
  },
  FailedValidateSendRequest: { json: Schema.String, error: ReportedError },
  ClickedSend: {},
  SucceededSendRequest: { sent: StampedJson },
  FailedSendRequest: { error: ReportedError },
  ClickedToggleCard: {},
  ClickedCloseCard: {},
  ClickedClearCardErrors: {},
  RequestedOpenCardErrors: {},
  RequestedCloseCardErrors: {},
})
export type RpcChannelMessage = typeof RpcChannelMessage.Type
