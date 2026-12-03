import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'

import { unknownFailure } from '../call'
import { type CallHandle, RpcHandle, resolveMethod } from '../service'
import { loadRegistry, rpcTestLayer } from '../testing.fixture'
import { SendRequest, ValidateSendRequest } from './command'

/** The channel's Commands, over a call slot and a registry the test can reach too. */
const commandsLayer = Layer.mergeAll(ValidateSendRequest.layer, SendRequest.layer).pipe(
  Layer.provideMerge(rpcTestLayer)
)

/**
 * A live bidirectional call that counts what is sent on it and answers with the place of each
 * request; sending fails when told to.
 */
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

            return { seq: calls.sent + 1, isOnWire: calls.sent > 1 }
          })
    ),
    stop: Effect.void,
  }

  return { handle, calls }
})

describe('Commands on a live call', () => {
  it.effect('ValidateSendRequest fails when the card has no live call', () =>
    Effect.gen(function* () {
      const message = yield* ValidateSendRequest.make({ json: '{}' }).effect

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
      const slot = yield* RpcHandle
      const { handle } = yield* makeHandle(yield* loadRegistry)
      yield* slot.set(handle)

      const valid = yield* ValidateSendRequest.make({ json: '{"symbol":"AAPL"}' }).effect
      const invalid = yield* ValidateSendRequest.make({ json: '{"smybol":""}' }).effect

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

  it.effect("SendRequest sends on the card's live call and reports where each request went", () =>
    Effect.gen(function* () {
      const slot = yield* RpcHandle
      const working = yield* makeHandle(yield* loadRegistry)
      yield* slot.set(working.handle)

      const queued = yield* SendRequest.make({ json: '{"symbol":"AAPL"}' }).effect
      const direct = yield* SendRequest.make({ json: '{"symbol":"MSFT"}' }).effect

      assert.strictEqual(working.calls.sent, 2)
      assert.deepInclude(queued, { _tag: 'SucceededSendRequest', seq: 2, isOnWire: false })
      assert.deepInclude(direct, { _tag: 'SucceededSendRequest', seq: 3, isOnWire: true })
      assert.include(
        direct._tag === 'SucceededSendRequest' ? direct.submitted.json : '',
        '"symbol": "MSFT"'
      )
    }).pipe(Effect.provide(commandsLayer))
  )

  it.effect('SendRequest reports a send that fails, and a card with no live call', () =>
    Effect.gen(function* () {
      const slot = yield* RpcHandle
      const missing = yield* SendRequest.make({ json: '{}' }).effect
      const refusing = yield* makeHandle(yield* loadRegistry, { sendFails: true })
      yield* slot.set(refusing.handle)
      const refused = yield* SendRequest.make({ json: '{"symbol":"AAPL"}' }).effect
      const unparsable = yield* SendRequest.make({ json: '{"smybol":""}' }).effect

      assert.deepInclude(missing._tag === 'FailedSendRequest' ? missing.error : {}, {
        type: 'UNKNOWN',
        message: 'The call is no longer open.',
      })
      assert.deepInclude(refused._tag === 'FailedSendRequest' ? refused.error : {}, {
        type: 'UNKNOWN',
        message: 'send refused',
      })
      assert.strictEqual(unparsable._tag, 'FailedSendRequest')
      assert.strictEqual(refusing.calls.sent, 0)
    }).pipe(Effect.provide(commandsLayer))
  )
})
