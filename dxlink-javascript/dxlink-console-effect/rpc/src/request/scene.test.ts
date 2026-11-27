import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import { Locator } from '@effect/ui/testing'
import { Select } from '@effect/ui-kit'
import { describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { ChannelRequestEvents } from '@dxfeed/dxlink-console-effect-core'

import { Summary } from '../domain'
import { registryOf } from '../domain/descriptors.fixture'
import { REGISTRY_NOT_RETAINED } from '../service'
import {
  LoadDescriptorUrl,
  RpcConfigCodec,
  RpcRequestMessage,
  type RpcRequestModel,
  definitionsOf,
  emptyModel,
  makeRpcRequestNoDeps,
  selectService,
} from './index'

const services = Summary.summarizeRegistry(registryOf())

const RpcRequest = makeRpcRequestNoDeps({ descriptorSetUrl: '/proto/docs', isUrlLocked: false })

const REGISTRY_ID = 1
const ACCOUNT_TEMPLATE = JSON.stringify({ id: '' }, null, 2)
const ORDER_TEMPLATE = JSON.stringify(
  { symbol: '', quantity: '0', live: false, price: 0, side: 'BUY' },
  null,
  2
)

const loaded = { registryId: REGISTRY_ID, source: '/proto/docs', services }

/** The form after its definitions loaded, on the account service. */
const loadedModel: RpcRequestModel = {
  ...emptyModel('/proto/docs'),
  maybeDefinitions: Option.some(definitionsOf(loaded)),
}

/** The loaded form with the order service selected. */
const orderModel = selectService(loadedModel, 'demo.v1.OrderService')

/** A request that fits its method, as the `validation` query reports it. */
const passed = { validation: Option.none() }

const serviceTrigger = HtmlLocator.role('combobox', { name: 'Service' })
const methodTrigger = HtmlLocator.role('combobox', { name: 'Method' })
const sideTrigger = HtmlLocator.role('combobox', { name: 'side' })
const options = HtmlLocator.role('option')
const loadButton = HtmlLocator.role('button', { name: 'Load' })
const loadFromFile = HtmlLocator.role('button', { name: 'Load from file' })
const requestJson = HtmlLocator.label('Request JSON')
const openChannel = HtmlLocator.role('button', { name: 'Open channel' })
const alert = HtmlLocator.role('alert')

describe('service definitions', () => {
  it.effect('with nothing loaded the form offers only to load definitions', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.expect(HtmlLocator.label('Descriptor set URL'))
        .toHaveValue('/proto/docs')
        .expect(loadButton)
        .toBeDisabled(false)
        .expect(loadFromFile)
        .toBeDisabled(false)
        .expect(serviceTrigger)
        .toBeAbsent()
        .expect(methodTrigger)
        .toBeAbsent()
        .expect(requestJson)
        .toBeAbsent()
        .expect(openChannel)
        .toBeDisabled()
    })
  )

  it.effect('a blank URL cannot be loaded', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.type(HtmlLocator.label('Descriptor set URL'), '  ').expect(loadButton).toBeDisabled()
    })
  )

  it.effect('a pinned URL is shown but cannot be edited', () =>
    Effect.gen(function* () {
      const pinned = makeRpcRequestNoDeps({ descriptorSetUrl: '/proto/docs', isUrlLocked: true })
      const s = yield* HtmlScene.make(pinned, {})
      s.expect(HtmlLocator.label('Descriptor set URL'))
        .toBeDisabled()
        .expect(Locator.text('Fixed by this deployment.'))
        .toExist()
        .expect(loadButton)
        .toBeDisabled(false)
    })
  )

  it.effect('loading shows the pickers on the first service and the fields of its request', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.click(loadButton)
        .expectExact(LoadDescriptorUrl.make({ url: '/proto/docs' }))
        .expect(loadButton)
        .toBeDisabled()
        .expect(loadFromFile)
        .toBeDisabled()
        .resolve(LoadDescriptorUrl, RpcRequestMessage.SucceededLoadDescriptors(loaded))
        .loaded('validation', Option.none())
        .expect(Locator.text('2 services from /proto/docs'))
        .toExist()
        .expect(serviceTrigger)
        .toHaveText('demo.v1.AccountService')
        .expect(methodTrigger)
        .toHaveText('Get — REQUEST_RESPONSE')
        .expect(Locator.text('One request, one response.'))
        .toExist()
        .expect(methodTrigger)
        .toHaveAttribute('aria-describedby', /description-method$/)
        .expect(options)
        .toBeAbsent()
        .expect(HtmlLocator.label('id'))
        .toHaveValue('')
        .expect(requestJson)
        .toHaveValue(ACCOUNT_TEMPLATE)
        .expect(alert)
        .toBeAbsent()
        .expect(openChannel)
        .toBeDisabled(false)
    })
  )

  it.effect('a failed load says so and keeps the definitions loaded before', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(loadedModel, passed)
        .click(loadButton)
        .resolve(
          LoadDescriptorUrl,
          RpcRequestMessage.FailedLoadDescriptors({ source: '/proto/docs', reason: 'HTTP 404' })
        )
        .expect(alert)
        .toHaveText('Could not load definitions from /proto/docs: HTTP 404')
        .expect(serviceTrigger)
        .toHaveText('demo.v1.AccountService')
    })
  )
})

describe('picking a call', () => {
  it.effect('the service list offers every loaded service and marks the selected one', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(loadedModel, passed)
        .childEmit(Select, 'service', { _tag: 'RequestedOpen', reason: 'trigger-press' })
        .expect(options)
        .toHaveCount(2)
        .expect(HtmlLocator.role('option', { name: 'demo.v1.AccountService' }))
        .toHaveAttribute('data-selected', '')
        .expect(HtmlLocator.role('option', { name: 'demo.v1.OrderService' }))
        .toHaveAttribute('data-selected', false)
    })
  )

  it.effect('selecting a service shows its methods and a control per editable field', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(loadedModel, passed)
        .childEmit(Select, 'service', { _tag: 'RequestedOpen', reason: 'trigger-press' })
        .childEmit(Select, 'service', {
          _tag: 'Picked',
          value: 'demo.v1.OrderService',
          reason: 'item-press',
        })
        .loaded('validation', Option.none())
        .childEmit(Select, 'service', { _tag: 'RequestedClose', reason: 'item-press' })
        .expect(options)
        .toBeAbsent()
        .expect(serviceTrigger)
        .toHaveText('demo.v1.OrderService')
        .expect(methodTrigger)
        .toHaveText('Issue — REQUEST_RESPONSE')
        .expect(HtmlLocator.label('symbol'))
        .toHaveValue('')
        .expect(HtmlLocator.label('quantity'))
        .toHaveValue('0')
        .expect(Locator.text('64-bit — sent as a string'))
        .toExist()
        .expect(HtmlLocator.label('live'))
        .toBeChecked(false)
        .expect(HtmlLocator.label('price'))
        .toHaveValue('0')
        .expect(sideTrigger)
        .toHaveText('BUY')
        .expect(Locator.text('demo.v1.Side'))
        .toExist()
        .childEmit(Select, 'field-5', { _tag: 'RequestedOpen', reason: 'trigger-press' })
        .expect(options)
        .toHaveCount(2)
        .expect(HtmlLocator.role('option', { name: 'BUY' }))
        .toHaveAttribute('data-selected', '')
        .expect(HtmlLocator.role('option', { name: 'SELL' }))
        .toExist()
    })
  )

  it.effect('a client-streaming method is listed but disabled', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(orderModel, passed)
        .childEmit(Select, 'method', { _tag: 'RequestedOpen', reason: 'trigger-press' })
        .expect(options)
        .toHaveCount(3)
        .expect(HtmlLocator.role('option', { name: 'Collect — STREAM_RESPONSE' }))
        .toHaveAttribute('data-disabled', '')
        .expect(HtmlLocator.role('option', { name: 'Issue — REQUEST_RESPONSE' }))
        .toHaveAttribute('data-disabled', false)
        .expect(HtmlLocator.role('option', { name: 'Trade — STREAM_STREAM' }))
        .toHaveAttribute('data-disabled', false)
    })
  )

  it.effect('selecting a bidirectional method describes its interaction model', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(orderModel, passed)
        .childEmit(Select, 'method', { _tag: 'RequestedOpen', reason: 'trigger-press' })
        .childEmit(Select, 'method', { _tag: 'Picked', value: 'trade', reason: 'item-press' })
        .loaded('validation', Option.none())
        .childEmit(Select, 'method', { _tag: 'RequestedClose', reason: 'item-press' })
        .expect(methodTrigger)
        .toHaveText('Trade — STREAM_STREAM')
        .expect(Locator.text('A stream of requests, a stream of responses.'))
        .toExist()
    })
  )
})

describe('writing the request', () => {
  it.effect('a generated field writes into the request JSON', () =>
    Effect.gen(function* () {
      const edited = JSON.stringify(
        { symbol: 'AAPL', quantity: '0', live: false, price: 0, side: 'BUY' },
        null,
        2
      )
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(orderModel, passed)
        .type(HtmlLocator.label('symbol'), 'AAPL')
        .expect(openChannel)
        .toBeDisabled()
        .loaded('validation', Option.none())
        .expect(requestJson)
        .toHaveValue(edited)
        .expect(HtmlLocator.label('symbol'))
        .toHaveValue('AAPL')
        .expect(openChannel)
        .toBeDisabled(false)
    })
  )

  it.effect('picking an enum value writes its name into the request JSON', () =>
    Effect.gen(function* () {
      const edited = JSON.stringify(
        { symbol: '', quantity: '0', live: false, price: 0, side: 'SELL' },
        null,
        2
      )
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(orderModel, passed)
        .childEmit(Select, 'field-5', { _tag: 'RequestedOpen', reason: 'trigger-press' })
        .childEmit(Select, 'field-5', { _tag: 'Picked', value: 'SELL', reason: 'item-press' })
        .loaded('validation', Option.none())
        .childEmit(Select, 'field-5', { _tag: 'RequestedClose', reason: 'item-press' })
        .expect(options)
        .toBeAbsent()
        .expect(requestJson)
        .toHaveValue(edited)
        .expect(sideTrigger)
        .toHaveText('SELL')
    })
  )

  it.effect('an invalid request is shown with its error', () =>
    Effect.gen(function* () {
      const edited = '{"idd": ""}'
      const error = 'cannot decode message demo.v1.Ack from JSON: key "idd" is unknown'
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(loadedModel, passed)
        .type(requestJson, edited)
        .expect(alert)
        .toBeAbsent()
        .loaded('validation', Option.some(error))
        .expect(alert)
        .toHaveText(error)
        .expect(openChannel)
        .toBeDisabled()
    })
  )

  it.effect('text that is not a JSON object stands the generated fields down', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(loadedModel, passed)
        .type(requestJson, '[')
        .loaded('validation', Option.some('Invalid JSON: unexpected end of input'))
        .expect(HtmlLocator.label('id'))
        .toBeAbsent()
        .expect(serviceTrigger)
        .toExist()
        .expect(methodTrigger)
        .toExist()
        .expect(Locator.text('Fields are editable again once the request below is a JSON object.'))
        .toExist()
        .expect(alert)
        .toHaveText('Invalid JSON: unexpected end of input')
    })
  )

  it.effect('a request whose definitions are no longer loaded says to load them again', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(loadedModel, passed)
        .type(requestJson, '{"id": "1"}')
        .loadFailed('validation', REGISTRY_NOT_RETAINED)
        .expect(alert)
        .toHaveText(REGISTRY_NOT_RETAINED)
    })
  )
})

describe('opening the channel', () => {
  it.effect('"Open channel" opens the selected call with the checked request', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcRequest, {})
      s.given(orderModel, passed)
        .click(openChannel)
        .emitted(
          ChannelRequestEvents.RequestedOpen({
            config: RpcConfigCodec.encode({
              registryId: REGISTRY_ID,
              serviceName: 'demo.v1.OrderService',
              methodLocalName: 'issue',
              methodName: 'Issue',
              modelLabel: 'REQUEST_RESPONSE',
              isBidirectional: false,
              inputTypeName: 'demo.v1.Order',
              outputTypeName: 'demo.v1.Ack',
              requestJson: ORDER_TEMPLATE,
              requestTemplate: ORDER_TEMPLATE,
            }),
          })
        )
    })
  )
})
