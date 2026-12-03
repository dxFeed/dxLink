import { UiSchema } from 'effect/ui'
import { Schema } from 'effect'

import { ReportedError } from '@dxfeed/dxlink-console-effect-core'

import { StampedJson } from './model'

export const RpcChannelMessage = UiSchema.TaggedEnum({
  /**
   * The call was started with its opening request, which is submitted locally: the transport
   * sends it once the server confirms the channel.
   */
  SucceededOpenCall: { submitted: StampedJson },
  FailedOpenCall: { error: ReportedError },
  /** The requests up to and including `throughSeq` went out on the open channel. */
  SentRequests: { throughSeq: Schema.Finite },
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
  /** A request was handed to the call: `seq` is its place, `isOnWire` whether it went out. */
  SucceededSendRequest: { submitted: StampedJson, seq: Schema.Finite, isOnWire: Schema.Boolean },
  FailedSendRequest: { error: ReportedError },
  ClickedToggleCard: {},
  ClickedCloseCard: {},
  ClickedClearCardErrors: {},
  RequestedOpenCardErrors: {},
  RequestedCloseCardErrors: {},
})
export type RpcChannelMessage = typeof RpcChannelMessage.Type
