// @vitest-environment happy-dom
import { Component, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { TestClock } from 'effect/testing'

import { DxLinkClient } from '@dxfeed/dxlink-console-effect-core'

import { makeConnectedClient } from '../client.fixture'
import { registryOf } from '../domain/descriptors.fixture'
import { type Config, RpcConfigCodec } from '../request/model'
import { makeRegistryStore } from '../service'
import { makeRpcChannel } from './component'

const config = (registryId: number, symbol: string): Config => ({
  registryId,
  serviceName: 'demo.v1.OrderService',
  methodLocalName: 'trade',
  methodName: 'Trade',
  modelLabel: 'STREAM_STREAM',
  isBidirectional: true,
  inputTypeName: 'demo.v1.Order',
  outputTypeName: 'demo.v1.Ack',
  requestJson: `{"symbol":"${symbol}"}`,
  requestTemplate: '{}',
})

const card = (id: string) => Locator.attr('aria-label', `RPC #${id}`)
const sendBox = (id: string) => Locator.inside(card(id), HtmlLocator.label('Send another request'))
const sendButton = (id: string) =>
  Locator.inside(card(id), HtmlLocator.role('button', { name: 'Send' }))
const closeButton = (id: string) =>
  Locator.inside(card(id), HtmlLocator.role('button', { name: 'Close channel' }))

const symbols = (payloads: ReadonlyArray<unknown>) =>
  payloads.map((payload) =>
    typeof payload === 'object' && payload !== null && 'symbol' in payload
      ? payload.symbol
      : payload
  )

/** Longer than one window of call events, so what the call reported has reached the card. */
const settleEvents = TestHost.settle.pipe(
  Effect.andThen(TestClock.adjust('250 millis')),
  Effect.andThen(TestHost.settle)
)

/** Two RPC cards side by side, as the channels area renders them, on one dxLink client. */
const makeCards = (registryId: number, store: ReturnType<typeof makeRegistryStore>) => {
  const RpcChannel = makeRpcChannel(store)
  const CardsMessage = UiSchema.TaggedEnum({ ClickedNothing: {} })

  return Html.component({ name: 'Cards', model: Schema.Struct({}), message: CardsMessage }).make({
    init: () => ({}),
    update: { ClickedNothing: ($) => $.model },
    view: (h) =>
      h.div(
        RpcChannel(h, {
          key: 'a',
          props: { channelId: 'a', config: RpcConfigCodec.encode(config(registryId, 'A0')) },
        }),
        RpcChannel(h, {
          key: 'b',
          props: { channelId: 'b', config: RpcConfigCodec.encode(config(registryId, 'B0')) },
        })
      ),
  })
}

describe('two RPC channels on one connection', () => {
  it.effect('each card sends on its own call, and closing one leaves the other running', () =>
    Effect.gen(function* () {
      const server = makeConnectedClient()
      const store = makeRegistryStore()
      const registryId = yield* store.add(registryOf())
      const Cards = makeCards(registryId, store).pipe(
        Component.provide(Layer.succeed(DxLinkClient, server.client))
      )

      const play = yield* HtmlPlay.make(Cards, {})
      yield* TestHost.settle
      const requested = server.requestedChannels()
      assert.strictEqual(requested.length, 2)

      // Before the server opens the channels nothing is on the wire: a request sent now waits.
      yield* play.type(sendBox('a'), '{"symbol":"A-early"}')
      yield* TestHost.settle
      yield* play.click(sendButton('a'))
      yield* TestHost.settle
      yield* play
        .expect(Locator.inside(card('a'), Locator.text('queued until the channel opens')))
        .toExist()
      assert.deepStrictEqual(requested.map(server.dataOn), [[], []])

      requested.forEach(server.open)
      yield* settleEvents
      const [channelA = -1, channelB = -1] = [...requested].sort((left, right) =>
        String(symbols(server.dataOn(left))[0]).localeCompare(
          String(symbols(server.dataOn(right))[0])
        )
      )
      assert.deepStrictEqual(symbols(server.dataOn(channelA)), ['A0', 'A-early'])
      assert.deepStrictEqual(symbols(server.dataOn(channelB)), ['B0'])
      yield* play
        .expect(Locator.inside(card('a'), Locator.text('queued until the channel opens')))
        .toBeAbsent()

      yield* play.type(sendBox('b'), '{"symbol":"B1"}')
      yield* TestHost.settle
      yield* play.click(sendButton('b'))
      yield* TestHost.settle
      yield* play.type(sendBox('a'), '{"symbol":"A1"}')
      yield* TestHost.settle
      yield* play.click(sendButton('a'))
      yield* TestHost.settle
      assert.deepStrictEqual(symbols(server.dataOn(channelA)), ['A0', 'A-early', 'A1'])
      assert.deepStrictEqual(symbols(server.dataOn(channelB)), ['B0', 'B1'])

      yield* play.click(closeButton('a'))
      yield* TestHost.settle
      assert.deepStrictEqual(server.cancelledChannels(), [channelA])
      yield* play.expect(sendBox('a')).toBeAbsent()
      yield* play.expect(Locator.inside(card('a'), Locator.text('call cancelled'))).toExist()

      yield* play.type(sendBox('b'), '{"symbol":"B2"}')
      yield* TestHost.settle
      yield* play.click(sendButton('b'))
      yield* TestHost.settle
      assert.deepStrictEqual(symbols(server.dataOn(channelB)), ['B0', 'B1', 'B2'])
      assert.deepStrictEqual(symbols(server.dataOn(channelA)), ['A0', 'A-early', 'A1'])
    }).pipe(Effect.provide(TestHost.layer()))
  )
})
