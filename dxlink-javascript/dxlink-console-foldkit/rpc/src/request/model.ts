import { UiSchema } from '@effect/ui'
import { Array, Option, Predicate, Schema, pipe } from 'effect'
import { AsyncResult } from 'effect/reactivity'

import { makeChannelConfig } from '@dxfeed/dxlink-console-foldkit-core'

import { Summary } from '../domain'

export const Load = UiSchema.TaggedEnum({
  Idle: {},
  Loading: {},
  Failed: { error: Schema.String },
})
export type Load = typeof Load.Type

/** The verdict on a request as it currently reads. */
export const Validation = UiSchema.TaggedEnum({
  /** Not checked yet: nothing may be sent on an unchecked request. */
  Pending: {},
  Valid: {},
  Invalid: { error: Schema.String },
})
export type Validation = typeof Validation.Type

/** The key of the service picker, among the form's pickers. */
export const SERVICE_PICKER = 'service'

/** The key of the method picker, among the form's pickers. */
export const METHOD_PICKER = 'method'

/** The key of the picker of the enum field of the request with this key. */
export const enumPicker = (fieldId: string): string => `field-${fieldId}`

/** The request being written for the selected method. */
export const RequestDraft = Schema.Struct({
  /** ECMAScript name of the method. */
  methodName: Schema.String,
  /** The request message being edited, as protobuf-JSON. */
  json: Schema.String,
})
export type RequestDraft = typeof RequestDraft.Type

/** The draft a method starts with: its request template. */
export const draftOf = (method: Summary.MethodSummary): RequestDraft => ({
  methodName: method.localName,
  json: method.requestTemplate,
})

const parseJson = Option.liftThrowable((text: string): unknown => JSON.parse(text))

/** The request as a JSON object, or `None` while the text is not one. */
export const parseRequestObject = (
  json: string
): Option.Option<Readonly<Record<string, unknown>>> =>
  pipe(
    parseJson(json),
    Option.filter(Predicate.isObject),
    Option.filter((value) => !Array.isArray(value))
  )

/** The request text with one field of the request object set to `value`. */
export const writeRequestField = (
  request: Readonly<Record<string, unknown>>,
  jsonName: string,
  value: unknown
): string => JSON.stringify({ ...request, [jsonName]: value }, null, 2)

export const Selection = Schema.Struct({
  /** Fully qualified name of the selected service. */
  serviceName: Schema.String,
  /** `None` while the service has no method selected, as when it declares none the wire can carry. */
  maybeRequest: Schema.Option(RequestDraft),
})
export type Selection = typeof Selection.Type

/**
 * One loaded descriptor set and what is selected in it. A selection exists only inside the
 * definitions it was made in, so replacing the definitions replaces the selection with them.
 */
export const Definitions = Schema.Struct({
  /** The identity the registry behind this summary is addressable by in `RpcRegistry`. */
  registryId: Schema.Finite,
  /** Where the descriptor set came from — a URL or a file name. */
  source: Schema.String,
  services: Schema.Array(Summary.ServiceSummary),
  /** `None` only when the descriptor set declares no services. */
  maybeSelection: Schema.Option(Selection),
})
export type Definitions = typeof Definitions.Type

/**
 * RPC channel-request form.
 *
 * The loaded definitions are held here rather than re-fetched per dialog open, so a
 * descriptor set is loaded once and several channels can be opened against it. `load` is
 * the state of the latest attempt to load a set; the definitions of the previous successful
 * one stay usable while it runs and after it fails. The verdict on the request is not here:
 * it is the `validation` query's result, kept per request beside the Model.
 */
export const RpcRequestModel = Schema.Struct({
  /** Descriptor-set endpoint, kept between opens. */
  url: Schema.String,
  load: Load,
  maybeDefinitions: Schema.Option(Definitions),
  /** The key of the picker whose list is open: {@link SERVICE_PICKER}, {@link METHOD_PICKER} or an {@link enumPicker}. */
  maybeOpenPicker: Schema.Option(Schema.String),
})
export type RpcRequestModel = typeof RpcRequestModel.Type

/** The form before anything is loaded, on the given descriptor-set endpoint. */
export const emptyModel = (url: string): RpcRequestModel => ({
  url,
  load: Load.Idle(),
  maybeDefinitions: Option.none(),
  maybeOpenPicker: Option.none(),
})

/** What a channel is opened with: the call, named, and what the card shows about it. */
export const Config = Schema.Struct({
  /** The registry the call's descriptors are resolved from. */
  registryId: Schema.Finite,
  serviceName: Schema.String,
  methodLocalName: Schema.String,
  methodName: Schema.String,
  modelLabel: Schema.String,
  isBidirectional: Schema.Boolean,
  inputTypeName: Schema.String,
  outputTypeName: Schema.String,
  /** The request to open the channel with; valid against the method's input when built. */
  requestJson: Schema.String,
  requestTemplate: Schema.String,
})
export type Config = typeof Config.Type

/** How a {@link Config} crosses from the request form to the channel. */
export const RpcConfigCodec = makeChannelConfig(Config)

export const findService = (
  definitions: Definitions,
  typeName: string
): Option.Option<Summary.ServiceSummary> =>
  Array.findFirst(definitions.services, (service) => service.typeName === typeName)

export const selectedServiceOf = (
  definitions: Definitions
): Option.Option<Summary.ServiceSummary> =>
  Option.flatMap(definitions.maybeSelection, ({ serviceName }) =>
    findService(definitions, serviceName)
  )

/** The selected method with the request being written for it. */
export type SelectedCall = Readonly<{
  definitions: Definitions
  serviceName: string
  method: Summary.MethodSummary
  request: RequestDraft
}>

export const selectedCallOf = (definitions: Definitions): Option.Option<SelectedCall> =>
  Option.flatMap(definitions.maybeSelection, ({ serviceName, maybeRequest }) =>
    Option.flatMap(maybeRequest, (request) =>
      pipe(
        findService(definitions, serviceName),
        Option.flatMap((service) =>
          Array.findFirst(service.methods, (method) => method.localName === request.methodName)
        ),
        Option.map((method) => ({ definitions, serviceName, method, request }))
      )
    )
  )

export const selectedService = (model: RpcRequestModel): Option.Option<Summary.ServiceSummary> =>
  Option.flatMap(model.maybeDefinitions, selectedServiceOf)

export const selectedCall = (model: RpcRequestModel): Option.Option<SelectedCall> =>
  Option.flatMap(model.maybeDefinitions, selectedCallOf)

/** The request being written, or `None` while no method is selected. */
export const selectedRequest = (model: RpcRequestModel): Option.Option<RequestDraft> =>
  Option.map(selectedCall(model), ({ request }) => request)

/** A request as the `validation` query checks it: the method it names, and its text. */
export const CheckedRequest = Schema.Struct({
  registryId: Schema.Finite,
  serviceName: Schema.String,
  methodName: Schema.String,
  json: Schema.String,
})
export type CheckedRequest = typeof CheckedRequest.Type

/** The request the form currently asks a verdict on, or `None` while no method is selected. */
export const checkedRequestOf = (model: RpcRequestModel): Option.Option<CheckedRequest> =>
  Option.map(selectedCall(model), ({ definitions, serviceName, request }) => ({
    registryId: definitions.registryId,
    serviceName,
    methodName: request.methodName,
    json: request.json,
  }))

/**
 * The verdict on the current request, from the `validation` query's result: what is wrong
 * with it, if anything, or why it could not be checked. Until the query has a result for
 * the request as it reads now, the request is unchecked.
 */
export const validationOf = (
  result: AsyncResult.AsyncResult<Option.Option<string>, string>
): Validation =>
  AsyncResult.isWaiting(result)
    ? Validation.Pending()
    : AsyncResult.match(result, {
        onInitial: () => Validation.Pending(),
        onSuccess: ({ value }) =>
          Option.match(value, {
            onNone: () => Validation.Valid(),
            onSome: (error) => Validation.Invalid({ error }),
          }),
        onFailure: (failure) =>
          Validation.Invalid({
            error: Option.getOrElse(
              AsyncResult.error(failure),
              () => 'The request could not be checked.'
            ),
          }),
      })

/**
 * "Open channel" is enabled exactly when this is `Some`: a method the wire can carry is
 * selected and the request, as it currently reads, was checked against it and passed.
 */
export const toConfig = (model: RpcRequestModel, validation: Validation): Option.Option<Config> =>
  pipe(
    selectedCall(model),
    Option.filter(({ method }) => method.isSupported && validation._tag === 'Valid'),
    Option.map(({ definitions, serviceName, method, request }) => ({
      registryId: definitions.registryId,
      serviceName,
      methodLocalName: method.localName,
      methodName: method.name,
      modelLabel: method.modelLabel,
      isBidirectional: method.isBidirectional,
      inputTypeName: method.inputTypeName,
      outputTypeName: method.outputTypeName,
      requestJson: request.json,
      requestTemplate: method.requestTemplate,
    }))
  )

export type RequestOptions = Readonly<{
  descriptorSetUrl: string
  /**
   * Whether the deployment pinned the descriptor-set URL. A pinned URL is read-only rather
   * than hidden, and Load still works: in a debug console the definitions being called
   * against are worth seeing even when they cannot be pointed somewhere else.
   */
  isUrlLocked: boolean
}>
