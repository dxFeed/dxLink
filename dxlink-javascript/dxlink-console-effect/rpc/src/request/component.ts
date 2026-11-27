import { Component } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Layer, Option, String } from 'effect'
import { FetchHttpClient } from 'effect/http'

import { ChannelRequestEvents, Kit } from '@dxfeed/dxlink-console-effect-core'

import { type RegistryStore, RpcRegistry } from '../service'
import { LoadDescriptorFile, LoadDescriptorUrl, ValidateRequest } from './command'
import { RpcRequestMessage } from './message'
import {
  Load,
  METHOD_PICKER,
  type RequestOptions,
  RpcConfigCodec,
  RpcRequestModel,
  SERVICE_PICKER,
  checkedRequestOf,
  emptyModel,
  enumPicker,
  toConfig,
  validationOf,
} from './model'
import {
  closePicker,
  definitionsOf,
  openPicker,
  selectEnumValue,
  selectMethod,
  selectService,
  writeRequestJson,
} from './update'
import { RequestFormBody } from './view'

/**
 * The RPC request form without its Layers, for a test that provides its own.
 *
 * Built per plugin, since the descriptor-set endpoint and whether it is pinned are the
 * plugin's settings and the console mounts a Request with no props.
 */
export const makeRpcRequestNoDeps = (options: RequestOptions) =>
  Html.component({
    name: 'RpcRequest',
    model: RpcRequestModel,
    message: RpcRequestMessage,
    events: ChannelRequestEvents,
    queries: {
      validation: {
        query: ValidateRequest,
        dropPrevious: true,
        args: ({ model }) => Option.getOrUndefined(checkedRequestOf(model)),
      },
    },
  }).make({
    init: () => emptyModel(options.descriptorSetUrl),
    update: {
      UpdatedUrl: ($, { value }) => (options.isUrlLocked ? $.model : $.evolve({ url: value })),
      ClickedLoadUrl: ($) =>
        $.model.load._tag === 'Loading' || String.isEmpty($.model.url.trim())
          ? $.model
          : $.evolve({ load: Load.Loading() }).run(LoadDescriptorUrl.make({ url: $.model.url })),
      ClickedLoadFile: ($) =>
        $.model.load._tag === 'Loading'
          ? $.model
          : $.evolve({ load: Load.Loading() }).run(LoadDescriptorFile.make()),
      SucceededLoadDescriptors: ($, loaded) =>
        $.evolve({ load: Load.Idle(), maybeDefinitions: Option.some(definitionsOf(loaded)) }),
      FailedLoadDescriptors: ($, { source, reason }) =>
        $.evolve({
          load: Load.Failed({ error: `Could not load definitions from ${source}: ${reason}` }),
        }),
      CancelledLoadDescriptorFile: ($) => $.evolve({ load: Load.Idle() }),
      RequestedOpenServiceSelect: ($) => openPicker($.model, SERVICE_PICKER),
      RequestedCloseServiceSelect: ($) => closePicker($.model, SERVICE_PICKER),
      PickedServiceSelectChoice: ($, { typeName }) => selectService($.model, typeName),
      RequestedOpenMethodSelect: ($) => openPicker($.model, METHOD_PICKER),
      RequestedCloseMethodSelect: ($) => closePicker($.model, METHOD_PICKER),
      PickedMethodSelectChoice: ($, { localName }) => selectMethod($.model, localName),
      RequestedOpenEnumSelect: ($, { fieldId }) => openPicker($.model, enumPicker(fieldId)),
      RequestedCloseEnumSelect: ($, { fieldId }) => closePicker($.model, enumPicker(fieldId)),
      PickedEnumSelectChoice: ($, { fieldId, valueName }) =>
        selectEnumValue($.model, fieldId, valueName),
      UpdatedRequestJson: ($, { value }) => writeRequestJson($.model, value),
      ClickedOpenChannel: ($) =>
        Option.match(toConfig($.model, validationOf($.queries.validation)), {
          onNone: () => $.model,
          onSome: (config) =>
            $.emit(ChannelRequestEvents.RequestedOpen({ config: RpcConfigCodec.encode(config) })),
        }),
      ClickedCancel: ($) => $.emit(ChannelRequestEvents.RequestedCancel()),
    },
    view: (h, model) => {
      const validation = validationOf(h.queries.validation)

      return Kit.RequestForm(h, {
        onOpen: Option.as(toConfig(model, validation), RpcRequestMessage.ClickedOpenChannel()),
        onCancel: RpcRequestMessage.ClickedCancel(),
        children: [RequestFormBody(h, model, validation, options.isUrlLocked)],
      })
    },
  })

/**
 * The RPC request form with its Commands and its query, over the plugin's registry store. The
 * browser's `fetch` is provided here: the app composes plugins and provides no channel services.
 */
export const makeRpcRequest = (options: RequestOptions, store: RegistryStore) =>
  makeRpcRequestNoDeps(options).pipe(
    Component.provide(
      Layer.mergeAll(LoadDescriptorUrl.layer, LoadDescriptorFile.layer, ValidateRequest.layer).pipe(
        Layer.provide(Layer.mergeAll(RpcRegistry.layerOf(store), FetchHttpClient.layer))
      )
    )
  )
