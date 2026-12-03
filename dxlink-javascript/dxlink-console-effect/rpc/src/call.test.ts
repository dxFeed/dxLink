import { assert, describe, it } from '@effect/vitest'
import { Effect, Option, Result } from 'effect'

import { create } from '@bufbuild/protobuf'
import { map } from 'rxjs'

import { CALL_NOT_OPEN, type CallEvent, makeRequestInput, startCall } from './call'
import { MAX_PENDING_REQUESTS } from './channel/model'
import { makeConnectedClient } from './client.fixture'
import { registryOf } from './domain/descriptors.fixture'

const order = (symbol: string) => ({ symbol })

describe('makeRequestInput', () => {
  it('holds requests until the first subscription, drains them in order, then only forwards', () => {
    const sentThrough: Array<number> = []
    const input = makeRequestInput((throughSeq) => {
      sentThrough.push(throughSeq)
    })

    const before = [input.submit(order('A')), input.submit(order('B'))]
    const first: Array<unknown> = []
    const subscription = input.requests.subscribe((request) => {
      first.push(request)
    })
    const after = input.submit(order('C'))

    assert.deepStrictEqual(before, [
      Result.succeed({ seq: 1, isOnWire: false }),
      Result.succeed({ seq: 2, isOnWire: false }),
    ])
    assert.deepStrictEqual(after, Result.succeed({ seq: 3, isOnWire: true }))
    assert.deepStrictEqual(first, [order('A'), order('B'), order('C')])
    assert.deepStrictEqual(sentThrough, [2])

    // Nothing is retained: a later subscriber would see only what comes after it.
    subscription.unsubscribe()
    const second: Array<unknown> = []
    input.requests.subscribe((request) => {
      second.push(request)
    })
    assert.deepStrictEqual(second, [])
    assert.deepStrictEqual(sentThrough, [2])
  })

  it(`holds at most ${MAX_PENDING_REQUESTS} requests while the channel opens`, () => {
    const input = makeRequestInput(() => undefined)
    const held = Array.from({ length: MAX_PENDING_REQUESTS }, (_, index) =>
      input.submit(order(String(index)))
    )
    const refused = input.submit(order('one too many'))

    assert.isTrue(held.every(Result.isSuccess))
    assert.isTrue(Result.isFailure(refused))
    assert.include(
      Result.isFailure(refused) ? refused.failure.message : '',
      `${MAX_PENDING_REQUESTS} requests are already waiting`
    )

    const forwarded: Array<unknown> = []
    input.requests.subscribe((request) => {
      forwarded.push(request)
    })
    assert.strictEqual(forwarded.length, MAX_PENDING_REQUESTS)
    assert.isTrue(Result.isSuccess(input.submit(order('room again'))))
  })

  it('refuses requests once the transport let go of them, or the call was stopped', () => {
    const detached = makeRequestInput(() => undefined)
    detached.requests.subscribe().unsubscribe()
    const stopped = makeRequestInput(() => undefined)
    stopped.complete()

    for (const input of [detached, stopped]) {
      const refused = input.submit(order('late'))
      assert.strictEqual(Result.isFailure(refused) ? refused.failure.message : '', CALL_NOT_OPEN)
    }
  })

  it('a request the open channel fails on is not counted as sent', () => {
    const sentThrough: Array<number> = []
    const input = makeRequestInput((throughSeq) => {
      sentThrough.push(throughSeq)
    })
    input.submit(order('A'))
    input.submit(order('B'))
    input.submit(order('C'))
    // NOTE: as the binding does when a request cannot be encoded: `map` errors the stream.
    input.requests
      .pipe(
        map((request) => {
          if (request['symbol'] === 'B') {
            throw new Error('cannot encode')
          }
          return request
        })
      )
      .subscribe({ error: () => undefined })

    assert.deepStrictEqual(sentThrough, [1])
  })
})

describe('startCall over the dxLink RPC transport', () => {
  const service = registryOf().getService('demo.v1.OrderService')
  if (service === undefined) {
    throw new Error('The test descriptor set has no OrderService')
  }
  const trade = service.method['trade']
  const issue = service.method['issue']
  if (trade === undefined || issue === undefined) {
    throw new Error('The test descriptor set has no Trade or Issue method')
  }
  const request = (symbol: string) => create(trade.input, { symbol })
  const symbols = (payloads: ReadonlyArray<unknown>) =>
    payloads.map((payload) =>
      typeof payload === 'object' && payload !== null && 'symbol' in payload
        ? payload.symbol
        : payload
    )

  it.effect(
    'a bidirectional call sends nothing before CHANNEL_OPENED, then drains in order and forwards',
    () =>
      Effect.gen(function* () {
        const server = makeConnectedClient()
        const events: Array<CallEvent> = []
        const handle = yield* startCall(server.client, service, trade, request('OPEN'), (event) => {
          events.push(event)
        })
        const send = Option.getOrThrow(handle.maybeSend)
        const [channel = -1] = server.requestedChannels()

        const queued = yield* send(request('EARLY'))
        assert.deepStrictEqual(queued, { seq: 2, isOnWire: false })
        assert.deepStrictEqual(server.dataOn(channel), [])
        assert.deepStrictEqual(events, [])

        server.open(channel)
        assert.deepStrictEqual(symbols(server.dataOn(channel)), ['OPEN', 'EARLY'])
        assert.deepStrictEqual(events, [{ _tag: 'Sent', throughSeq: 2 }])

        const direct = yield* send(request('LATER'))
        assert.deepStrictEqual(direct, { seq: 3, isOnWire: true })
        assert.deepStrictEqual(symbols(server.dataOn(channel)), ['OPEN', 'EARLY', 'LATER'])

        yield* handle.stop
        assert.deepStrictEqual(server.cancelledChannels(), [channel])
      })
  )

  it.effect('a bidirectional call the server closes before opening never sends its requests', () =>
    Effect.gen(function* () {
      const server = makeConnectedClient()
      const events: Array<CallEvent> = []
      const handle = yield* startCall(server.client, service, trade, request('OPEN'), (event) => {
        events.push(event)
      })
      const [channel = -1] = server.requestedChannels()
      yield* Option.getOrThrow(handle.maybeSend)(request('EARLY'))

      server.close(channel)

      assert.deepStrictEqual(server.dataOn(channel), [])
      assert.deepStrictEqual(events, [{ _tag: 'Ended' }])
      yield* handle.stop
    })
  )

  it.effect('a unary call waits for CHANNEL_OPENED to send its request', () =>
    Effect.gen(function* () {
      const server = makeConnectedClient()
      const events: Array<CallEvent> = []
      const handle = yield* startCall(server.client, service, issue, request('ONCE'), (event) => {
        events.push(event)
      })
      const [channel = -1] = server.requestedChannels()
      assert.deepStrictEqual(server.dataOn(channel), [])
      assert.isTrue(Option.isNone(handle.maybeSend))

      server.open(channel)
      server.respond(channel, { id: '1' })

      assert.deepStrictEqual(symbols(server.dataOn(channel)), ['ONCE'])
      assert.deepStrictEqual(
        events.map((event) => event._tag),
        ['Response']
      )
      assert.include(events[0]?._tag === 'Response' ? events[0].json : '', '"id": "1"')
      yield* handle.stop
    })
  )
})
