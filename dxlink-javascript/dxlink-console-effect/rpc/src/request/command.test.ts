import { HtmlFiles } from '@effect/ui/html'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'

import { binaryDescriptorSet } from '../domain/descriptors.fixture'
import { REGISTRY_NOT_RETAINED, RpcRegistry, makeRegistryStore } from '../service'
import { loadRegistry, run } from '../testing.fixture'
import { DESCRIPTOR_FILE_TYPES, LoadDescriptorFile, validateRequest } from './command'
import { RpcRequestMessage } from './message'

describe('validateRequest', () => {
  it('gives a verdict against the registry the request names', async () => {
    const verdicts = await run(
      Effect.gen(function* () {
        const registryId = yield* loadRegistry
        const checked = { registryId, serviceName: 'demo.v1.OrderService', methodName: 'issue' }

        return [
          yield* Effect.orDie(validateRequest({ ...checked, json: '{"symbol":"AAPL"}' })),
          yield* Effect.orDie(validateRequest({ ...checked, json: '{"smybol":"AAPL"}' })),
        ]
      })
    )

    assert.deepStrictEqual(verdicts[0], Option.none())
    assert.isTrue(verdicts[1] !== undefined && Option.isSome(verdicts[1]))
  })

  it('fails when the registry the request names is not retained', async () => {
    const reason = await run(
      Effect.gen(function* () {
        yield* loadRegistry

        return yield* Effect.match(
          validateRequest({
            registryId: 42,
            serviceName: 'demo.v1.OrderService',
            methodName: 'issue',
            json: '{}',
          }),
          { onFailure: (failure) => failure, onSuccess: () => 'checked' }
        )
      })
    )

    assert.strictEqual(reason, REGISTRY_NOT_RETAINED)
  })
})

describe('LoadDescriptorFile', () => {
  /** Run the Command with the user picking these files, or dismissing the picker with none. */
  const loadPicking = (files: ReadonlyArray<File>) => {
    const asked: Array<HtmlFiles.PickOptions> = []
    const store = makeRegistryStore()
    const picker: HtmlFiles.Files = {
      pick: (options) =>
        Effect.sync(() => {
          asked.push(options)

          return { opened: true, files }
        }),
    }

    return Effect.runPromise(
      LoadDescriptorFile.make().effect.pipe(
        Effect.provideService(HtmlFiles.Files, picker),
        Effect.provide(LoadDescriptorFile.layer.pipe(Layer.provide(RpcRegistry.layerOf(store))))
      )
    ).then(async (message) => ({
      message,
      asked,
      retained: await Effect.runPromise(store.get(1)),
    }))
  }

  it('retains the registry of the file picked and names the file', async () => {
    const { message, asked, retained } = await loadPicking([
      new File([binaryDescriptorSet()], 'set.binpb'),
    ])

    assert.deepStrictEqual(asked, [{ accept: DESCRIPTOR_FILE_TYPES }])
    assert.isTrue(message._tag === 'SucceededLoadDescriptors')
    assert.isTrue(
      message._tag === 'SucceededLoadDescriptors' &&
        message.registryId === 1 &&
        message.source === 'set.binpb' &&
        message.services.length === 2
    )
    assert.isTrue(Option.isSome(retained))
  })

  it('a dismissed picker is a cancelled load', async () => {
    const { message, retained } = await loadPicking([])

    assert.deepStrictEqual(message, RpcRequestMessage.CancelledLoadDescriptorFile())
    assert.deepStrictEqual(retained, Option.none())
  })

  it('a file that is not a descriptor set fails the load and names the file', async () => {
    const { message, retained } = await loadPicking([new File(['{"file":'], 'broken.json')])

    assert.isTrue(message._tag === 'FailedLoadDescriptors' && message.source === 'broken.json')
    assert.deepStrictEqual(retained, Option.none())
  })
})
