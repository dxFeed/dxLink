import { UiStruct } from '@effect/ui'
import { Array, Option, pipe } from 'effect'

import { Summary } from '../domain'
import {
  type Definitions,
  type RpcRequestModel,
  type Selection,
  draftOf,
  findService,
  parseRequestObject,
  selectedCallOf,
  selectedServiceOf,
  writeRequestField,
} from './model'

/*
 * What the form's messages do to its Model, as plain functions. A request is checked by the
 * `validation` query, which follows the Model on its own, so none of these asks for a verdict.
 */

/** A service selected on a method, or on none, with the editor on the shape of its request. */
const selectionOf = (
  service: Summary.ServiceSummary,
  maybeMethod: Option.Option<Summary.MethodSummary>
): Selection => ({
  serviceName: service.typeName,
  maybeRequest: Option.map(maybeMethod, draftOf),
})

const withSelection = (
  model: RpcRequestModel,
  definitions: Definitions,
  selection: Selection
): RpcRequestModel =>
  UiStruct.evolve(model, {
    maybeDefinitions: Option.some(
      UiStruct.evolve(definitions, { maybeSelection: Option.some(selection) })
    ),
  })

/**
 * Hold a newly loaded descriptor set. It replaces the current selection with its own: its
 * first service and that service's first supported method, as in a fresh dialog.
 */
export const loadDefinitions = (
  model: RpcRequestModel,
  loaded: Readonly<{
    registryId: number
    source: string
    services: ReadonlyArray<Summary.ServiceSummary>
  }>
): RpcRequestModel =>
  UiStruct.evolve(model, {
    maybeDefinitions: Option.some({
      ...loaded,
      maybeSelection: Option.map(Array.head(loaded.services), (service) =>
        selectionOf(service, Summary.firstSupportedMethod(service))
      ),
    }),
  })

/** Select a service and start on its first method the wire can carry. */
export const selectService = (model: RpcRequestModel, typeName: string): RpcRequestModel =>
  pipe(
    model.maybeDefinitions,
    Option.flatMap((definitions) =>
      Option.map(findService(definitions, typeName), (service) => ({ definitions, service }))
    ),
    Option.match({
      onNone: () => model,
      onSome: ({ definitions, service }) =>
        withSelection(
          model,
          definitions,
          selectionOf(service, Summary.firstSupportedMethod(service))
        ),
    })
  )

/**
 * Select a method of the selected service and start a request for it. A method the wire
 * cannot carry is not selectable, whatever asked for it.
 */
export const selectMethod = (model: RpcRequestModel, localName: string): RpcRequestModel =>
  pipe(
    model.maybeDefinitions,
    Option.flatMap((definitions) =>
      Option.flatMap(selectedServiceOf(definitions), (service) =>
        pipe(
          Array.findFirst(
            service.methods,
            (method) => method.localName === localName && method.isSupported
          ),
          Option.map((method) => ({ definitions, service, method }))
        )
      )
    ),
    Option.match({
      onNone: () => model,
      onSome: ({ definitions, service, method }) =>
        withSelection(model, definitions, selectionOf(service, Option.some(method))),
    })
  )

/** Replace the request text. Nothing changes while no method is selected. */
export const writeRequestJson = (model: RpcRequestModel, json: string): RpcRequestModel =>
  pipe(
    model.maybeDefinitions,
    Option.flatMap(selectedCallOf),
    Option.match({
      onNone: () => model,
      onSome: ({ definitions, serviceName, request }) =>
        withSelection(model, definitions, {
          serviceName,
          maybeRequest: Option.some(UiStruct.evolve(request, { json })),
        }),
    })
  )

/**
 * Write a value name into the enum field with this key. Nothing changes while the request
 * text is not a JSON object, or when the selected method has no such enum field.
 */
export const selectEnumValue = (
  model: RpcRequestModel,
  fieldId: string,
  valueName: string
): RpcRequestModel =>
  pipe(
    model.maybeDefinitions,
    Option.flatMap(selectedCallOf),
    Option.flatMap(({ method, request }) =>
      Option.flatMap(
        Array.findFirst(method.fields, (field) => field._tag === 'Enum' && field.key === fieldId),
        (field) =>
          Option.map(parseRequestObject(request.json), (requestObject) =>
            writeRequestField(requestObject, field.jsonName, valueName)
          )
      )
    ),
    Option.match({
      onNone: () => model,
      onSome: (json) => writeRequestJson(model, json),
    })
  )

/** Open the list of the picker with this key; any other list closes. */
export const openPicker = (model: RpcRequestModel, picker: string): RpcRequestModel =>
  UiStruct.evolve(model, { maybeOpenPicker: Option.some(picker) })

/** Close the list of the picker with this key, leaving any other list as it is. */
export const closePicker = (model: RpcRequestModel, picker: string): RpcRequestModel =>
  UiStruct.evolve(model, {
    maybeOpenPicker: Option.filter((open) => open !== picker),
  })
