import { HtmlFiles } from 'effect/ui/html'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'

import { binaryDescriptorSet } from '../domain/descriptors.fixture'
import { REGISTRY_NOT_RETAINED, RpcRegistry, makeRegistryStore } from '../service'
import { loadRegistry, rpcTestLayer } from '../testing.fixture'
import { DESCRIPTOR_FILE_TYPES, LoadDescriptorFile, validateRequest } from './command'
import { RpcRequestMessage } from './message'

describe('validateRequest', () => {
  it.effect('gives a verdict against the registry the request names', () =>
    Effect.gen(function* () {
      const registryId = yield* loadRegistry
      const checked = { registryId, serviceName: 'demo.v1.OrderService', methodName: 'issue' }

      const valid = yield* validateRequest({ ...checked, json: '{"symbol":"AAPL"}' })
      const invalid = yield* validateRequest({ ...checked, json: '{"smybol":"AAPL"}' })

      assert.deepStrictEqual(valid, Option.none())
      assert.isTrue(Option.isSome(invalid))
    }).pipe(Effect.provide(rpcTestLayer))
  )

  it.effect('fails when the registry the request names is not retained', () =>
    Effect.gen(function* () {
      yield* loadRegistry

      const reason = yield* Effect.flip(
        validateRequest({
          registryId: 42,
          serviceName: 'demo.v1.OrderService',
          methodName: 'issue',
          json: '{}',
        })
      )

      assert.strictEqual(reason, REGISTRY_NOT_RETAINED)
    }).pipe(Effect.provide(rpcTestLayer))
  )
})

describe('LoadDescriptorFile', () => {
  /** Run the Command with the user picking these files, or dismissing the picker with none. */
  const loadPicking = Effect.fnUntraced(function* (files: ReadonlyArray<File>) {
    const asked: Array<HtmlFiles.PickOptions> = []
    const store = makeRegistryStore()
    const picker: HtmlFiles.Files = {
      pick: (options) =>
        Effect.sync(() => {
          asked.push(options)

          return { opened: true, files }
        }),
      download: () => Effect.void,
    }

    const message = yield* LoadDescriptorFile.make().effect.pipe(
      Effect.provideService(HtmlFiles.Files, picker),
      Effect.provide(LoadDescriptorFile.layer.pipe(Layer.provide(RpcRegistry.layerOf(store))))
    )

    return { message, asked, retained: yield* store.get(1) }
  })

  it.effect('retains the registry of the file picked and names the file', () =>
    Effect.gen(function* () {
      const { message, asked, retained } = yield* loadPicking([
        new File([binaryDescriptorSet()], 'set.binpb'),
      ])

      assert.deepStrictEqual(asked, [{ accept: DESCRIPTOR_FILE_TYPES }])
      assert.isTrue(
        message._tag === 'SucceededLoadDescriptors' &&
          message.registryId === 1 &&
          message.source === 'set.binpb' &&
          message.services.length === 2
      )
      assert.isTrue(Option.isSome(retained))
    })
  )

  it.effect('a dismissed picker is a cancelled load', () =>
    Effect.gen(function* () {
      const { message, retained } = yield* loadPicking([])

      assert.deepStrictEqual(message, RpcRequestMessage.CancelledLoadDescriptorFile())
      assert.deepStrictEqual(retained, Option.none())
    })
  )

  it.effect('a file that is not a descriptor set fails the load and names the file', () =>
    Effect.gen(function* () {
      const { message, retained } = yield* loadPicking([new File(['{"file":'], 'broken.json')])

      assert.isTrue(message._tag === 'FailedLoadDescriptors' && message.source === 'broken.json')
      assert.deepStrictEqual(retained, Option.none())
    })
  )
})
