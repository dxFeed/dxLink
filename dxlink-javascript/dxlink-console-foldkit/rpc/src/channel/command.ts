import { Command } from '@effect/ui'
import { Effect, Option, Schema } from 'effect'

import { reportError } from '@dxfeed/dxlink-console-foldkit-core'

import { describeCallFailure, formatWireJson, unknownFailure } from '../call'
import { Descriptors } from '../domain'
import { type CallHandle, RpcHandles } from '../service'
import { RpcChannelMessage } from './message'
import { stampJson } from './model'

const CALL_NOT_OPEN = 'The call is no longer open.'

/**
 * Check the next request of a bidirectional call against the method's input message.
 * Gives a verdict, or reports that no live call is filed under the channel, since there is
 * then nothing to check against. Either result carries the text it is about, so one about
 * text that has since changed is recognisable. A newer check replaces one still running.
 */
export const validateSendRequest = (
  handles: Readonly<{ get: (channelId: string) => Effect.Effect<Option.Option<CallHandle>> }>,
  { channelId, json }: Readonly<{ channelId: string; json: string }>
): Effect.Effect<RpcChannelMessage> =>
  Effect.gen(function* () {
    const maybeHandle = yield* handles.get(channelId)
    if (Option.isNone(maybeHandle)) {
      const error = yield* reportError(unknownFailure(CALL_NOT_OPEN))

      return RpcChannelMessage.FailedValidateSendRequest({ json, error })
    }
    const parsed = Descriptors.parseRequest(maybeHandle.value.method.input, json)

    return RpcChannelMessage.SucceededValidateSendRequest({
      json,
      maybeError: 'error' in parsed ? Option.some(parsed.error) : Option.none(),
    })
  })

export class ValidateSendRequest extends Command.Service<ValidateSendRequest>()(
  'rpc/ValidateSendRequest',
  {
    args: { channelId: Schema.String, json: Schema.String },
    success: RpcChannelMessage,
    mode: 'switch',
  }
) {
  static readonly layer = this.toLayer(
    RpcHandles.useSync((handles) => (args) => validateSendRequest(handles, args))
  )
}

/** Send another request on a bidirectional call. Sends go out one at a time, in order. */
export class SendRequest extends Command.Service<SendRequest>()('rpc/SendRequest', {
  args: { channelId: Schema.String, json: Schema.String },
  success: RpcChannelMessage,
  mode: 'queue',
}) {
  static readonly layer = this.toLayer(
    RpcHandles.useSync(
      (handles) =>
        ({ channelId, json }) =>
          Effect.gen(function* () {
            const maybeHandle = yield* handles.get(channelId)
            const maybeSend = Option.flatMap(maybeHandle, ({ maybeSend }) => maybeSend)
            if (Option.isNone(maybeHandle) || Option.isNone(maybeSend)) {
              return yield* Effect.fail(unknownFailure(CALL_NOT_OPEN))
            }
            const { method } = maybeHandle.value
            const send = maybeSend.value

            const parsed = Descriptors.parseRequest(method.input, json)
            if ('error' in parsed) {
              return yield* Effect.fail(unknownFailure(parsed.error))
            }
            const sentJson = yield* Effect.try({
              try: () => {
                send(parsed.message)

                return formatWireJson(method, parsed.message)
              },
              catch: describeCallFailure,
            })

            return RpcChannelMessage.SucceededSendRequest({ sent: yield* stampJson(sentJson) })
          }).pipe(
            Effect.catch((failure) =>
              Effect.map(reportError(failure), (error) =>
                RpcChannelMessage.FailedSendRequest({ error })
              )
            )
          )
    )
  )
}
