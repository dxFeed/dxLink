import { Effect, Layer } from 'effect'

import { registryOf } from './domain/descriptors.fixture'
import { RpcHandles, RpcRegistry, makeRegistryStore } from './service'

/** The plugin's own services, built fresh each time the Layer is provided. */
export const rpcTestLayer: Layer.Layer<RpcRegistry | RpcHandles> = Layer.mergeAll(
  Layer.sync(RpcRegistry, makeRegistryStore),
  RpcHandles.layer
)

/** Retain the registry of the test descriptor set and return its identity. */
export const loadRegistry = Effect.gen(function* () {
  const store = yield* RpcRegistry

  return yield* store.add(registryOf())
})
