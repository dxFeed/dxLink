import { assert, describe, expect, it } from '@effect/vitest'
import { Cause, Effect, Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { vi } from 'vitest'

import { clone, toBinary } from '@bufbuild/protobuf'
import { FileDescriptorSetSchema } from '@bufbuild/protobuf/wkt'

import {
  binaryDescriptorSet,
  descriptorSet,
  jsonDescriptorSet,
  registryOf,
} from './descriptors.fixture'
import {
  createRequestTemplate,
  decodeRegistry,
  fetchDescriptorSet,
  formatMessage,
  isMethodSupported,
  listServices,
  parseRequest,
} from './descriptors'
import { summarizeRegistry } from './summary'

const orderMessage = () => {
  const service = registryOf().getService('demo.v1.OrderService')
  const method = service?.method['issue']
  if (method === undefined) {
    throw new Error('missing test descriptor')
  }

  return method.input
}

const SERVICE_NAMES = ['demo.v1.AccountService', 'demo.v1.OrderService']

describe('decodeRegistry', () => {
  it('reads a binary descriptor set', () => {
    expect(listServices(registryOf()).map((service) => service.typeName)).toEqual(SERVICE_NAMES)
  })

  it('reads a protobuf-JSON descriptor set', () => {
    // Which encoding an endpoint serves is its own choice, so both are accepted and told
    // apart by the first non-whitespace byte.
    expect(
      listServices(registryOf(jsonDescriptorSet())).map((service) => service.typeName)
    ).toEqual(SERVICE_NAMES)
  })
})

describe('isMethodSupported', () => {
  it('rejects client-streaming methods, which the dxLink wire cannot carry', () => {
    const service = registryOf().getService('demo.v1.OrderService')

    expect(service?.methods.filter(isMethodSupported).map((method) => method.name)).toEqual([
      'Issue',
      'Trade',
    ])
  })
})

describe('a descriptor set that omits json_name', () => {
  // dxLink's own /proto/docs serves one: only the bundled google/protobuf files carry
  // json_name, and protobuf-es assigns it straight through instead of deducing it.
  const stripped = () => {
    const copy = clone(FileDescriptorSetSchema, descriptorSet)
    copy.file.forEach((file) => {
      file.messageType.forEach((message) => {
        message.field.forEach((field) => {
          field.jsonName = ''
        })
      })
    })

    return toBinary(FileDescriptorSetSchema, copy)
  }

  const strippedOrderMessage = () => {
    const message = registryOf(stripped()).getMessage('demo.v1.Order')
    if (message === undefined) {
      throw new Error('missing test descriptor')
    }

    return message
  }

  const FIELD_NAMES = ['symbol', 'quantity', 'live', 'price', 'side']

  it('deduces the JSON name from the field name', () => {
    expect(strippedOrderMessage().fields.map((field) => field.jsonName)).toEqual(FIELD_NAMES)
  })

  it.effect('encodes a request under the deduced names, not one empty key', () =>
    Effect.gen(function* () {
      // Left alone, every field of the message lands on `""` and all but the last is lost —
      // a request no server can read.
      const message = strippedOrderMessage()
      const request = yield* parseRequest(message, '{"symbol":"AAPL","quantity":"10"}')

      assert.deepStrictEqual(formatMessage(message, request), {
        symbol: 'AAPL',
        quantity: '10',
      })
    })
  )

  it('keys the request template by the deduced names', () => {
    expect(Object.keys(createRequestTemplate(strippedOrderMessage()))).toEqual(FIELD_NAMES)
  })
})

describe('createRequestTemplate', () => {
  it('opens the editor on the shape of the message, in protobuf-JSON terms', () => {
    // 64-bit integers are strings in protobuf-JSON and enums are their value names — a
    // template that used the ECMAScript shapes instead would not survive a round trip.
    expect(createRequestTemplate(orderMessage())).toEqual({
      symbol: '',
      quantity: '0',
      live: false,
      price: 0,
      side: 'BUY',
    })
  })
})

describe('parseRequest', () => {
  it.effect('accepts a request that matches the descriptor', () =>
    Effect.gen(function* () {
      const request = yield* parseRequest(
        orderMessage(),
        '{"symbol":"AAPL","quantity":"10","side":"SELL"}'
      )

      expect(request).toEqual(expect.objectContaining({ symbol: 'AAPL', quantity: 10n, side: 1 }))
    })
  )

  it.effect('reports malformed JSON before anything reaches the wire', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseRequest(orderMessage(), '{"symbol":'))

      assert.include(error.message, 'Invalid JSON')
    })
  )

  it.effect('reports a field the message does not declare', () =>
    Effect.gen(function* () {
      // A silently dropped typo is the failure mode this form exists to prevent.
      const error = yield* Effect.flip(parseRequest(orderMessage(), '{"smybol":"AAPL"}'))

      assert.include(error.message, 'smybol')
    })
  )

  it.effect('reports a value of the wrong type', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseRequest(orderMessage(), '{"live":"yes"}'))

      assert.include(error.message, 'live')
    })
  )
})

describe('summarizeRegistry', () => {
  const services = summarizeRegistry(registryOf())
  const orderService = services.find((service) => service.typeName === 'demo.v1.OrderService')

  it('lists every method with its dxLink interaction model', () => {
    expect(
      orderService?.methods.map((method) => [
        method.name,
        method.localName,
        method.modelLabel,
        method.isSupported,
        method.isBidirectional,
      ])
    ).toEqual([
      ['Issue', 'issue', 'REQUEST_RESPONSE', true, false],
      ['Collect', 'collect', 'STREAM_RESPONSE', false, false],
      ['Trade', 'trade', 'STREAM_STREAM', true, true],
    ])
  })

  it('describes the request fields a generated control can edit', () => {
    expect(orderService?.methods[0]?.fields.map((field) => [field._tag, field.name])).toEqual([
      ['Text', 'symbol'],
      ['Text', 'quantity'],
      ['Bool', 'live'],
      ['Number', 'price'],
      ['Enum', 'side'],
    ])
  })

  it('carries the request template as canonical protobuf-JSON text', () => {
    expect(JSON.parse(orderService?.methods[0]?.requestTemplate ?? '')).toEqual({
      symbol: '',
      quantity: '0',
      live: false,
      price: 0,
      side: 'BUY',
    })
  })
})

describe('decodeRegistry of bytes that are not a descriptor set', () => {
  it.effect('fails with a DescriptorSetError rather than throwing', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(decodeRegistry(new TextEncoder().encode('{"file":')))

      assert.strictEqual(error._tag, 'DescriptorSetError')
    })
  )
})

describe('fetchDescriptorSet', () => {
  /** The browser's HTTP client over a stand-in for its `fetch`. */
  const httpWith = (fetchStub: typeof fetch) =>
    FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetchStub)))

  it.effect('asks for the binary representation, and for nothing that matches JSON', () =>
    Effect.gen(function* () {
      // dxLink's schema endpoint negotiates on Accept and treats a wildcard as a vote for
      // JSON, so a request that carries one gets the larger representation back.
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(binaryDescriptorSet(), { status: 200 }))

      yield* Effect.provide(fetchDescriptorSet('/proto/docs'), httpWith(fetchMock))

      const accept = String(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('accept'))
      assert.include(accept, 'application/protobuf')
      assert.notInclude(accept, '*')
      assert.notInclude(accept, 'json')
    })
  )

  it.effect('reads whichever representation the endpoint actually serves', () =>
    Effect.gen(function* () {
      // The Accept header is a request, not a guarantee: an endpoint that only speaks
      // protobuf-JSON still has to work.
      const registry = yield* Effect.provide(
        fetchDescriptorSet('/proto/docs'),
        httpWith(
          vi
            .fn<typeof fetch>()
            .mockResolvedValue(new Response(jsonDescriptorSet(), { status: 200 }))
        )
      )

      assert.deepStrictEqual(
        listServices(registry).map((service) => service.typeName),
        SERVICE_NAMES
      )
    })
  )

  it.effect('reports the status when the endpoint refuses', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Effect.provide(
          fetchDescriptorSet('/proto/docs'),
          httpWith(
            vi
              .fn<typeof fetch>()
              .mockResolvedValue(new Response(null, { status: 404, statusText: 'Not Found' }))
          )
        )
      )

      assert.include(error.message, '404')
    })
  )

  it.effect('explains an opaque network failure, keeping the original as the cause', () =>
    Effect.gen(function* () {
      const cause = new TypeError('Failed to fetch')
      const error = yield* Effect.flip(
        Effect.provide(
          fetchDescriptorSet('http://elsewhere/proto/docs'),
          httpWith(vi.fn<typeof fetch>().mockRejectedValue(cause))
        )
      )

      assert.match(error.message, /cross-origin/)
      assert.include(Cause.pretty(Cause.fail(error.cause)), 'Failed to fetch')
    })
  )

  it.effect('reports bytes that are not a descriptor set', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Effect.provide(
          fetchDescriptorSet('/proto/docs'),
          httpWith(
            vi.fn<typeof fetch>().mockResolvedValue(new Response('{"file":', { status: 200 }))
          )
        )
      )

      assert.strictEqual(error._tag, 'DescriptorSetError')
    })
  )
})
