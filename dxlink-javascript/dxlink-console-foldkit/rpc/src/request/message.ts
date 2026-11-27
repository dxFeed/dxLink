import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import { Summary } from '../domain'

export const RpcRequestMessage = UiSchema.TaggedEnum({
  UpdatedUrl: { value: Schema.String },
  ClickedLoadUrl: {},
  ClickedLoadFile: {},
  SucceededLoadDescriptors: {
    registryId: Schema.Finite,
    source: Schema.String,
    services: Schema.Array(Summary.ServiceSummary),
  },
  FailedLoadDescriptors: { source: Schema.String, reason: Schema.String },
  CancelledLoadDescriptorFile: {},
  RequestedOpenServiceSelect: {},
  RequestedCloseServiceSelect: {},
  PickedServiceSelectChoice: { typeName: Schema.String },
  RequestedOpenMethodSelect: {},
  RequestedCloseMethodSelect: {},
  PickedMethodSelectChoice: { localName: Schema.String },
  /** From the picker of the enum field of the request with this key. */
  RequestedOpenEnumSelect: { fieldId: Schema.String },
  RequestedCloseEnumSelect: { fieldId: Schema.String },
  PickedEnumSelectChoice: { fieldId: Schema.String, valueName: Schema.String },
  UpdatedRequestJson: { value: Schema.String },
  ClickedOpenChannel: {},
  ClickedCancel: {},
})
export type RpcRequestMessage = typeof RpcRequestMessage.Type
