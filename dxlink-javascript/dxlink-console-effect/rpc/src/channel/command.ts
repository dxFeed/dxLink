import { Command } from 'effect/ui'
import { Effect, Option, Schema } from 'effect'

import { type ChannelHandleSlot, reportError } from '@dxfeed/dxlink-console-effect-core'

import { CALL_NOT_OPEN, describeCallFailure, formatWireJson, unknownFailure } from '../call'
import { Descriptors } from '../domain'
import { type CallHandle, RpcHandle } from '../service'
import { RpcChannelMessage } from './message'
import { stampJson } from './model'

/**
 * Check the next request of a bidirectional call against the method's input message.
 * Gives a verdict, or reports that the card has no live call, since there is then nothing to
 * check against. Either result carries the text it is about, so one about text that has since
 * changed is recognisable. A newer check replaces one still running.
 */
export const validateSendRequest = Effect.fnUntraced(function* (
  slot: ChannelHandleSlot<CallHandle>,
  { json }: Readonly<{ json: string }>
): Effect.fn.Return<RpcChannelMessage> {
  const maybeHandle = yield* slot.get
  if (Option.isNone(maybeHandle)) {
    const error = yield* reportError(unknownFailure(CALL_NOT_OPEN))

    return RpcChannelMessage.FailedValidateSendRequest({ json, error })
  }

  return RpcChannelMessage.SucceededValidateSendRequest({
    json,
    maybeError: yield* Descriptors.requestError(maybeHandle.value.method.input, json),
  })
})

/** Check the next request against the live call of the card that issued the Command. */
export class ValidateSendRequest extends Command.Service<ValidateSendRequest>()(
  'rpc/ValidateSendRequest',
  {
    args: { json: Schema.String },
    success: RpcChannelMessage,
    mode: 'switch',
  }
) {
  static readonly layer = this.toLayer(
    RpcHandle.useSync((slot) => (args) => validateSendRequest(slot, args))
  )
}

/**
 * Send another request on the bidirectional call of the card that issued the Command. Sends
 * go out one at a time, in order; a request sent before the channel opens waits for it, and
 * the result says which happened.
 */
export class SendRequest extends Command.Service<SendRequest>()('rpc/SendRequest', {
  args: { json: Schema.String },
  success: RpcChannelMessage,
  mode: 'queue',
}) {
  static readonly layer = this.toLayer(
    RpcHandle.useSync((slot) =>
      Effect.fn('SendRequest')(
        function* ({ json }: Readonly<{ json: string }>) {
          const maybeHandle = yield* slot.get
          const maybeSend = Option.flatMap(maybeHandle, ({ maybeSend }) => maybeSend)
          if (Option.isNone(maybeHandle) || Option.isNone(maybeSend)) {
            return yield* unknownFailure(CALL_NOT_OPEN)
          }
          const { method } = maybeHandle.value

          const request = yield* Effect.mapError(
            Descriptors.parseRequest(method.input, json),
            (error) => unknownFailure(error.message)
          )
          const submittedJson = yield* Effect.try({
            try: () => formatWireJson(method, request),
            catch: describeCallFailure,
          })
          const { seq, isOnWire } = yield* maybeSend.value(request)

          return RpcChannelMessage.SucceededSendRequest({
            submitted: yield* stampJson(submittedJson),
            seq,
            isOnWire,
          })
        },
        Effect.catch((failure) =>
          Effect.map(reportError(failure), (error) =>
            RpcChannelMessage.FailedSendRequest({ error })
          )
        )
      )
    )
  )
}
