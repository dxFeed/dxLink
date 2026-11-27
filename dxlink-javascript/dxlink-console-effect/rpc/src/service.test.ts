import { assert, describe, it } from '@effect/vitest'
import { Array, Effect, Option } from 'effect'

import { registryOf } from './domain/descriptors.fixture'
import {
  MAX_RETAINED_REGISTRIES,
  type MethodAddress,
  REGISTRY_NOT_RETAINED,
  RpcRegistry,
  resolveMethod,
} from './service'
import { loadRegistry, rpcTestLayer } from './testing.fixture'

const issue = { serviceName: 'demo.v1.OrderService', methodLocalName: 'issue' }

/** Why a method could not be resolved, or `resolved` when it could. */
const resolutionOf = (address: MethodAddress) =>
  Effect.match(resolveMethod(address), {
    onFailure: (error) => error.message,
    onSuccess: () => 'resolved',
  })

describe('the registry store', () => {
  it.effect('each registry gets its own identity and is resolved by it', () =>
    Effect.gen(function* () {
      const store = yield* RpcRegistry
      const first = registryOf()
      const second = registryOf()
      const firstId = yield* store.add(first)
      const secondId = yield* store.add(second)

      assert.notStrictEqual(firstId, secondId)
      assert.strictEqual(Option.getOrUndefined(yield* store.get(firstId)), first)
      assert.strictEqual(Option.getOrUndefined(yield* store.get(secondId)), second)
      assert.deepStrictEqual(yield* store.get(99), Option.none())
    }).pipe(Effect.provide(rpcTestLayer))
  )

  it.effect(
    'only the most recent registries are retained, and a dropped one is reported as gone',
    () =>
      Effect.gen(function* () {
        const firstId = yield* loadRegistry
        const laterIds = yield* Effect.all(
          Array.makeBy(MAX_RETAINED_REGISTRIES, () => loadRegistry)
        )
        const store = yield* RpcRegistry
        const retained = yield* Effect.all(
          Array.map(laterIds, (registryId) => store.get(registryId))
        )

        assert.deepStrictEqual(yield* store.get(firstId), Option.none())
        assert.isTrue(Array.every(retained, Option.isSome))
        assert.strictEqual(
          yield* resolutionOf({ registryId: firstId, ...issue }),
          REGISTRY_NOT_RETAINED
        )
      }).pipe(Effect.provide(rpcTestLayer))
  )

  it.effect('a method the registry does not declare is named in the failure', () =>
    Effect.gen(function* () {
      const registryId = yield* loadRegistry
      const error = yield* resolutionOf({
        registryId,
        serviceName: 'demo.v1.OrderService',
        methodLocalName: 'cancel',
      })

      assert.strictEqual(error, 'The loaded definitions do not declare demo.v1.OrderService/cancel')
    }).pipe(Effect.provide(rpcTestLayer))
  )
})
