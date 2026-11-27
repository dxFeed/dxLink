import { Story } from '@effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { ChannelRequestEvents } from '@dxfeed/dxlink-console-foldkit-core'

import { Descriptors, Summary } from '../domain'
import { binaryDescriptorSet } from '../domain/descriptors.fixture'
import { REGISTRY_NOT_RETAINED } from '../service'
import {
  LoadDescriptorFile,
  LoadDescriptorUrl,
  type RequestOptions,
  RpcConfigCodec,
  RpcRequestMessage,
  type RpcRequestModel,
  Validation,
  checkedRequestOf,
  emptyModel,
  enumPicker,
  makeRpcRequestNoDeps,
  toConfig,
  validationOf,
} from './index'

const services = Summary.summarizeRegistry(Descriptors.parseDescriptorSet(binaryDescriptorSet()))

const options: RequestOptions = { descriptorSetUrl: '/proto/docs', isUrlLocked: false }
const RpcRequest = makeRpcRequestNoDeps(options)

const REGISTRY_ID = 1
const ACCOUNT_TEMPLATE = '{\n  "id": ""\n}'
const ORDER_TEMPLATE = JSON.stringify(
  { symbol: '', quantity: '0', live: false, price: 0, side: 'BUY' },
  null,
  2
)

const loaded = RpcRequestMessage.SucceededLoadDescriptors({
  registryId: REGISTRY_ID,
  source: '/proto/docs',
  services,
})

type RequestStory = Story.Steps<typeof RpcRequest>

const validation = (s: RequestStory) => validationOf(s.queries.validation)
const config = (s: RequestStory) => toConfig(s.model, validation(s))
const checked = (s: RequestStory) => Option.getOrThrow(checkedRequestOf(s.model))
/** The args the `validation` query asks a verdict for, or `undefined` while it is disabled. */
const validationArgs = (s: RequestStory) =>
  s.queryInfo.find((query) => query.name === 'validation')?.args

/** The form after a descriptor set loaded and its preselected request passed validation. */
const loadedStory = Effect.gen(function* () {
  const s = yield* Story.make(RpcRequest, {})
  s.send(loaded).loaded('validation', Option.none())

  return s
})

/** The loaded form with the order service selected and its request checked. */
const orderStory = Effect.gen(function* () {
  const s = yield* loadedStory
  s.send(RpcRequestMessage.PickedServiceSelectChoice({ typeName: 'demo.v1.OrderService' })).loaded(
    'validation',
    Option.none()
  )

  return s
})

describe('loading definitions', () => {
  it.effect('the form starts on the configured URL with nothing loaded', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcRequest, {})
      assert.deepStrictEqual(s.model, emptyModel('/proto/docs'))
      assert.strictEqual(validationArgs(s), undefined)
      assert.deepStrictEqual(config(s), Option.none())
    })
  )

  it.effect('Load fetches the URL as typed', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcRequest, {})
      s.send(RpcRequestMessage.ClickedLoadUrl()).expectExact(
        LoadDescriptorUrl.make({ url: '/proto/docs' })
      )
      assert.strictEqual(s.model.load._tag, 'Loading')
      s.resolve(LoadDescriptorUrl, loaded).loaded('validation', Option.none())
      assert.strictEqual(s.model.load._tag, 'Idle')
      assert.deepStrictEqual(checked(s), {
        registryId: REGISTRY_ID,
        serviceName: 'demo.v1.AccountService',
        methodName: 'get',
        json: ACCOUNT_TEMPLATE,
      })
      assert.deepStrictEqual(validation(s), Validation.Valid())
    })
  )

  it.effect('a blank URL is not fetched', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcRequest, {})
      s.given((model: RpcRequestModel) => ({ ...model, url: '   ' }))
        .send(RpcRequestMessage.ClickedLoadUrl())
        .expectNone()
    })
  )

  it.effect('a loaded set preselects its first service and first supported method', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcRequest, {})
      s.send(loaded).expectNone()
      assert.deepStrictEqual(validationArgs(s), {
        registryId: REGISTRY_ID,
        serviceName: 'demo.v1.AccountService',
        methodName: 'get',
        json: ACCOUNT_TEMPLATE,
      })
      assert.deepStrictEqual(validation(s), Validation.Pending())
      assert.deepStrictEqual(config(s), Option.none())
      s.loaded('validation', Option.none())
    })
  )

  it.effect('a failed load names its source and keeps what was loaded before', () =>
    Effect.gen(function* () {
      const s = yield* loadedStory
      const before = s.model.maybeDefinitions
      s.send(RpcRequestMessage.ClickedLoadUrl()).resolve(
        LoadDescriptorUrl,
        RpcRequestMessage.FailedLoadDescriptors({ source: '/proto/docs', reason: '404 Not Found' })
      )
      assert.deepStrictEqual(s.model.load, {
        _tag: 'Failed',
        error: 'Could not load definitions from /proto/docs: 404 Not Found',
      })
      assert.deepStrictEqual(s.model.maybeDefinitions, before)
    })
  )

  it.effect('cancelling the file picker leaves the form idle', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcRequest, {})
      s.send(RpcRequestMessage.ClickedLoadFile())
        .expectExact(LoadDescriptorFile)
        .resolve(LoadDescriptorFile, RpcRequestMessage.CancelledLoadDescriptorFile())
      assert.deepStrictEqual(s.model, emptyModel('/proto/docs'))
    })
  )

  it.effect('a pinned URL cannot be edited, and still loads', () =>
    Effect.gen(function* () {
      const pinned = makeRpcRequestNoDeps({
        descriptorSetUrl: 'https://gateway.example.com/proto/docs',
        isUrlLocked: true,
      })
      const s = yield* Story.make(pinned, {})
      s.send(RpcRequestMessage.UpdatedUrl({ value: 'https://elsewhere.test' }))
      assert.strictEqual(s.model.url, 'https://gateway.example.com/proto/docs')
      s.send(RpcRequestMessage.ClickedLoadUrl())
        .expectExact(LoadDescriptorUrl.make({ url: 'https://gateway.example.com/proto/docs' }))
        .resolve(
          LoadDescriptorUrl,
          RpcRequestMessage.FailedLoadDescriptors({ source: 'x', reason: 'y' })
        )
    })
  )
})

describe('selecting a call', () => {
  it.effect('selecting a service rebuilds the request from its first supported method', () =>
    Effect.gen(function* () {
      const s = yield* loadedStory
      s.send(RpcRequestMessage.PickedServiceSelectChoice({ typeName: 'demo.v1.OrderService' }))
      assert.deepStrictEqual(validationArgs(s), {
        registryId: REGISTRY_ID,
        serviceName: 'demo.v1.OrderService',
        methodName: 'issue',
        json: ORDER_TEMPLATE,
      })
      assert.deepStrictEqual(validation(s), Validation.Pending())
      s.loaded('validation', Option.none())
      assert.deepInclude(Option.getOrThrow(config(s)), {
        registryId: REGISTRY_ID,
        serviceName: 'demo.v1.OrderService',
        methodLocalName: 'issue',
        methodName: 'Issue',
        modelLabel: 'REQUEST_RESPONSE',
        isBidirectional: false,
        requestJson: ORDER_TEMPLATE,
      })
    })
  )

  it.effect('a client-streaming method is listed but cannot be selected', () =>
    Effect.gen(function* () {
      const s = yield* orderStory
      s.send(RpcRequestMessage.PickedMethodSelectChoice({ localName: 'collect' })).expectNone()
      assert.strictEqual(checked(s).methodName, 'issue')
    })
  )

  it.effect('a bidirectional method is selectable and says so in the config', () =>
    Effect.gen(function* () {
      const s = yield* orderStory
      s.send(RpcRequestMessage.PickedMethodSelectChoice({ localName: 'trade' })).loaded(
        'validation',
        Option.none()
      )
      assert.deepInclude(Option.getOrThrow(config(s)), {
        methodName: 'Trade',
        modelLabel: 'STREAM_STREAM',
        isBidirectional: true,
        requestTemplate: ORDER_TEMPLATE,
      })
    })
  )
})

describe('pickers', () => {
  it.effect('each picker opens and closes on its own', () =>
    Effect.gen(function* () {
      const s = yield* orderStory
      s.send(RpcRequestMessage.RequestedOpenEnumSelect({ fieldId: '5' }))
      assert.deepStrictEqual(s.model.maybeOpenPicker, Option.some(enumPicker('5')))
      s.send(RpcRequestMessage.RequestedCloseServiceSelect())
      assert.deepStrictEqual(s.model.maybeOpenPicker, Option.some(enumPicker('5')))
      s.send(RpcRequestMessage.RequestedOpenServiceSelect())
      assert.deepStrictEqual(s.model.maybeOpenPicker, Option.some('service'))
      s.send(RpcRequestMessage.RequestedCloseServiceSelect())
      assert.deepStrictEqual(s.model.maybeOpenPicker, Option.none())
    })
  )
})

describe('enum fields', () => {
  it.effect('a pick goes only to an enum field of the selected method', () =>
    Effect.gen(function* () {
      const s = yield* orderStory
      s.send(
        RpcRequestMessage.PickedServiceSelectChoice({ typeName: 'demo.v1.AccountService' })
      ).loaded('validation', Option.none())
      s.send(RpcRequestMessage.PickedEnumSelectChoice({ fieldId: '5', valueName: 'SELL' }))
      assert.strictEqual(checked(s).json, ACCOUNT_TEMPLATE)
    })
  )

  it.effect('picking a value writes its name into the request and asks for a verdict', () =>
    Effect.gen(function* () {
      const edited = JSON.stringify(
        { symbol: '', quantity: '0', live: false, price: 0, side: 'SELL' },
        null,
        2
      )
      const s = yield* orderStory
      s.send(RpcRequestMessage.PickedEnumSelectChoice({ fieldId: '5', valueName: 'SELL' }))
      assert.strictEqual(checked(s).json, edited)
      assert.deepStrictEqual(validation(s), Validation.Pending())
      s.loaded('validation', Option.none())
      assert.strictEqual(Option.getOrThrow(config(s)).requestJson, edited)
    })
  )

  it.effect('a pick leaves the text alone while it is not a JSON object', () =>
    Effect.gen(function* () {
      const s = yield* orderStory
      s.send(RpcRequestMessage.UpdatedRequestJson({ value: '[' }))
        .loaded('validation', Option.some('Invalid JSON'))
        .send(RpcRequestMessage.PickedEnumSelectChoice({ fieldId: '5', valueName: 'SELL' }))
      assert.strictEqual(checked(s).json, '[')
    })
  )
})

describe('validating the request', () => {
  it.effect('a request that passed opens a channel with its config', () =>
    Effect.gen(function* () {
      const s = yield* loadedStory
      const passed = Option.getOrThrow(config(s))
      s.send(RpcRequestMessage.ClickedOpenChannel()).emitted(
        ChannelRequestEvents.RequestedOpen({ config: RpcConfigCodec.encode(passed) })
      )
    })
  )

  it.effect('an edit closes the gate until its own verdict arrives', () =>
    Effect.gen(function* () {
      const edited = '{"idd": ""}'
      const s = yield* loadedStory
      s.send(RpcRequestMessage.UpdatedRequestJson({ value: edited }))
      assert.deepStrictEqual(validationArgs(s), { ...checked(s), json: edited })
      assert.deepStrictEqual(config(s), Option.none())
      s.loaded('validation', Option.some('unknown field "idd"'))
      assert.deepStrictEqual(validation(s), Validation.Invalid({ error: 'unknown field "idd"' }))
      assert.deepStrictEqual(config(s), Option.none())
      s.send(RpcRequestMessage.ClickedOpenChannel())
    })
  )

  it.effect('the verdict on the text before an edit is not taken for the edited text', () =>
    Effect.gen(function* () {
      const s = yield* loadedStory
      s.send(RpcRequestMessage.UpdatedRequestJson({ value: '{"id": "1"' }))
      assert.deepStrictEqual(validation(s), Validation.Pending())
      assert.deepStrictEqual(config(s), Option.none())
      s.keepPending('validation')
    })
  )

  it.effect('a request whose definitions are gone cannot be opened and says why', () =>
    Effect.gen(function* () {
      const s = yield* loadedStory
      s.send(RpcRequestMessage.UpdatedRequestJson({ value: '{"id": "1"}' })).loadFailed(
        'validation',
        REGISTRY_NOT_RETAINED
      )
      assert.deepStrictEqual(validation(s), Validation.Invalid({ error: REGISTRY_NOT_RETAINED }))
      assert.deepStrictEqual(config(s), Option.none())
    })
  )

  it.effect('a verdict against definitions that were since replaced is not taken', () =>
    Effect.gen(function* () {
      const s = yield* loadedStory
      s.send(
        RpcRequestMessage.SucceededLoadDescriptors({ registryId: 2, source: 'set.binpb', services })
      )
      assert.strictEqual(checked(s).registryId, 2)
      assert.deepStrictEqual(validation(s), Validation.Pending())
      assert.deepStrictEqual(config(s), Option.none())
      s.loaded('validation', Option.none())
    })
  )

  it.effect('Cancel asks the console to close the dialog', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcRequest, {})
      s.send(RpcRequestMessage.ClickedCancel()).emitted(ChannelRequestEvents.RequestedCancel())
    })
  )
})

describe('definitions and selection', () => {
  it.effect('a descriptor set with no services has nothing selected', () =>
    Effect.gen(function* () {
      const s = yield* loadedStory
      s.send(
        RpcRequestMessage.SucceededLoadDescriptors({ registryId: 2, source: 'empty', services: [] })
      ).expectNone()
      assert.deepStrictEqual(
        Option.getOrThrow(s.model.maybeDefinitions).maybeSelection,
        Option.none()
      )
      assert.strictEqual(validationArgs(s), undefined)
      assert.deepStrictEqual(config(s), Option.none())
    })
  )

  it.effect('a service with no supported method is selected without a request', () =>
    Effect.gen(function* () {
      const collectOnly = services.map((service) => ({
        ...service,
        methods: service.methods.filter((method) => !method.isSupported),
      }))
      const s = yield* Story.make(RpcRequest, {})
      s.send(
        RpcRequestMessage.SucceededLoadDescriptors({
          registryId: 3,
          source: 'x',
          services: collectOnly,
        })
      )
        .send(RpcRequestMessage.PickedServiceSelectChoice({ typeName: 'demo.v1.OrderService' }))
        .expectNone()
      assert.deepStrictEqual(
        Option.getOrThrow(s.model.maybeDefinitions).maybeSelection,
        Option.some({ serviceName: 'demo.v1.OrderService', maybeRequest: Option.none() })
      )
      assert.strictEqual(validationArgs(s), undefined)
      assert.deepStrictEqual(config(s), Option.none())
      const before = s.model
      s.send(RpcRequestMessage.UpdatedRequestJson({ value: '{}' }))
      assert.deepStrictEqual(s.model, before)
    })
  )

  it.effect('an edit with nothing loaded changes nothing', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcRequest, {})
      s.send(RpcRequestMessage.UpdatedRequestJson({ value: '{}' }))
        .send(RpcRequestMessage.PickedServiceSelectChoice({ typeName: 'demo.v1.OrderService' }))
        .send(RpcRequestMessage.PickedMethodSelectChoice({ localName: 'issue' }))
        .send(RpcRequestMessage.PickedEnumSelectChoice({ fieldId: '5', valueName: 'SELL' }))
        .expectNone()
      assert.deepStrictEqual(s.model, emptyModel('/proto/docs'))
    })
  )
})
