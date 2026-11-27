// @vitest-environment happy-dom
import { HtmlLocator, HtmlPlay, TestFiles } from '@effect/ui/html/testing'
import { Locator, TestHost } from '@effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'

import { binaryDescriptorSet } from '../domain/descriptors.fixture'
import { makeRegistryStore } from '../service'
import { RpcConfigCodec, makeRpcRequest } from './index'

const openChannel = HtmlLocator.role('button', { name: 'Open channel' })
const requestJson = HtmlLocator.label('Request JSON')

it.layer(Layer.mergeAll(TestHost.layer(), TestFiles.layer), { buildPerTest: true })(
  'the request form with its own Layers',
  (it) => {
    describe('a descriptor set picked from disk', () => {
      it.effect('loads, is checked by the real query, and opens a channel only when valid', () =>
        Effect.gen(function* () {
          const store = makeRegistryStore()
          const play = yield* HtmlPlay.make(
            makeRpcRequest({ descriptorSetUrl: '', isUrlLocked: false }, store),
            {}
          )
          yield* play.click(HtmlLocator.role('button', { name: 'Load from file' }))
          yield* TestFiles.choose([new File([binaryDescriptorSet()], 'set.binpb')])
          yield* TestHost.settle
          yield* play.expect(Locator.text('2 services from set.binpb')).toExist()
          yield* play.expect(requestJson).toHaveValue('{\n  "id": ""\n}')
          yield* play.expect(openChannel).toBeDisabled(false)
          assert.isTrue(Option.isSome(yield* store.get(1)))

          yield* play.type(requestJson, '{"idd": ""}')
          yield* play.expect(HtmlLocator.role('alert')).toExist()
          yield* play.expect(openChannel).toBeDisabled()

          yield* play.type(requestJson, '{"id": "42"}')
          yield* play.expect(HtmlLocator.role('alert')).toBeAbsent()
          yield* play.click(openChannel)
          const [event] = play.root.emitted
          assert.isTrue(event !== undefined && event._tag === 'RequestedOpen')
          assert.deepInclude(
            Option.getOrThrow(
              RpcConfigCodec.decode(
                event !== undefined && event._tag === 'RequestedOpen' ? event.config : null
              )
            ),
            {
              registryId: 1,
              serviceName: 'demo.v1.AccountService',
              methodLocalName: 'get',
              requestJson: '{"id": "42"}',
            }
          )
        })
      )
    })
  }
)
