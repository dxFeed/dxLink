import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'

import { unknownFailure } from '../call'
import { type CallHandle, RpcHandles, resolveMethod } from '../service'
import { loadRegistry, rpcTestLayer } from '../testing.fixture'
import { SendRequest, ValidateSendRequest } from './command'

/** The channel's Commands, over handles and a registry the test can reach too. */
const commandsLayer = Layer.mergeAll(ValidateSendRequest.layer, SendRequest.layer).pipe(
  Layer.provideMerge(rpcTestLayer)
)

/** A live bidirectional call that counts what is sent on it; sending fails when told to. */
const makeHandle = Effect.fnUntraced(function* (
  registryId: number,
  behaviour: Readonly<{ sendFails?: boolean }> = {}
) {
  const { method } = yield* Effect.orDie(
    resolveMethod({ registryId, serviceName: 'demo.v1.OrderService', methodLocalName: 'trade' })
  )
  const calls = { sent: 0 }
  const handle: CallHandle = {
    method,
    maybeSend: Option.some(() =>
      behaviour.sendFails === true
        ? Effect.fail(unknownFailure('send refused'))
        : Effect.sync(() => {
            calls.sent += 1
          })
    ),
    stop: Effect.void,
  }

  return { handle, calls }
})

describe('Commands on a live call', () => {
  it.effect('ValidateSendRequest fails when no call is filed under the channel', () =>
    Effect.gen(function* () {
      const message = yield* ValidateSendRequest.make({ channelId: '1', json: '{}' }).effect

      assert.isTrue(message._tag === 'FailedValidateSendRequest')
      assert.deepInclude(message, { json: '{}' })
      assert.deepInclude(message._tag === 'FailedValidateSendRequest' ? message.error : {}, {
        type: 'UNKNOWN',
        message: 'The call is no longer open.',
      })
    }).pipe(Effect.provide(commandsLayer))
  )

  it.effect('ValidateSendRequest gives a verdict against the method of the live call', () =>
    Effect.gen(function* () {
      const handles = yield* RpcHandles
      const { handle } = yield* makeHandle(yield* loadRegistry)
      yield* handles.put('1', handle)

      const valid = yield* ValidateSendRequest.make({ channelId: '1', json: '{"symbol":"AAPL"}' })
        .effect
      const invalid = yield* ValidateSendRequest.make({ channelId: '1', json: '{"smybol":""}' })
        .effect

      assert.deepStrictEqual(valid, {
        _tag: 'SucceededValidateSendRequest',
        json: '{"symbol":"AAPL"}',
        maybeError: Option.none(),
      })
      assert.isTrue(
        invalid._tag === 'SucceededValidateSendRequest' && Option.isSome(invalid.maybeError)
      )
    }).pipe(Effect.provide(commandsLayer))
  )

  it.effect('SendRequest sends on the live call, and reports a send that fails', () =>
    Effect.gen(function* () {
      const handles = yield* RpcHandles
      const registryId = yield* loadRegistry
      const working = yield* makeHandle(registryId)
      const refusing = yield* makeHandle(registryId, { sendFails: true })
      yield* handles.put('1', working.handle)
      yield* handles.put('2', refusing.handle)

      const sent = yield* SendRequest.make({ channelId: '1', json: '{"symbol":"AAPL"}' }).effect
      const refused = yield* SendRequest.make({ channelId: '2', json: '{"symbol":"AAPL"}' }).effect
      const missing = yield* SendRequest.make({ channelId: '3', json: '{}' }).effect

      assert.strictEqual(sent._tag, 'SucceededSendRequest')
      assert.strictEqual(working.calls.sent, 1)
      assert.deepInclude(refused._tag === 'FailedSendRequest' ? refused.error : {}, {
        type: 'UNKNOWN',
        message: 'send refused',
      })
      assert.deepInclude(missing._tag === 'FailedSendRequest' ? missing.error : {}, {
        type: 'UNKNOWN',
        message: 'The call is no longer open.',
      })
    }).pipe(Effect.provide(commandsLayer))
  )
})
