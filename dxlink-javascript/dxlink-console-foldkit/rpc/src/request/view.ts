import type { Html } from '@effect/ui/html'
import { Array, Option, Predicate, String } from 'effect'

import { Kit } from '@dxfeed/dxlink-console-foldkit-core'

import { Summary } from '../domain'
import { RpcRequestMessage } from './message'
import {
  type Definitions,
  Load,
  METHOD_PICKER,
  type RequestDraft,
  type RpcRequestModel,
  SERVICE_PICKER,
  Validation,
  enumPicker,
  parseRequestObject,
  selectedCallOf,
  selectedServiceOf,
  writeRequestField,
} from './model'

type H = Html.H<RpcRequestMessage>

const isPickerOpen = (model: RpcRequestModel, picker: string): boolean =>
  Option.contains(model.maybeOpenPicker, picker)

const withField = (
  request: Readonly<Record<string, unknown>>,
  jsonName: string,
  value: unknown
): RpcRequestMessage =>
  RpcRequestMessage.UpdatedRequestJson({ value: writeRequestField(request, jsonName, value) })

const FieldControl = (
  h: H,
  model: RpcRequestModel,
  field: Summary.RequestField,
  request: Readonly<Record<string, unknown>>
) => {
  const current = request[field.jsonName]

  return Summary.RequestField.match(field, {
    Enum: ({ key, name, typeName, valueNames }) =>
      Kit.ListboxField(h, {
        key: enumPicker(key),
        label: name,
        options: Array.map(valueNames, (valueName) => ({ value: valueName, label: valueName })),
        maybeValue: Option.liftPredicate(current, Predicate.isString),
        open: isPickerOpen(model, enumPicker(key)),
        helperText: typeName,
        onRequestedOpen: RpcRequestMessage.RequestedOpenEnumSelect({ fieldId: key }),
        onRequestedClose: RpcRequestMessage.RequestedCloseEnumSelect({ fieldId: key }),
        onPicked: (valueName) =>
          RpcRequestMessage.PickedEnumSelectChoice({ fieldId: key, valueName }),
      }),
    Bool: ({ key, name, jsonName }) =>
      h.div.class('flex items-end pb-2').children(
        Kit.Checkbox(h, {
          id: h.id('request-field', key),
          label: name,
          checked: current === true,
          onToggle: (checked) => withField(request, jsonName, checked),
        })
      ),
    Text: ({ key, name, jsonName, maybeHelp }) =>
      Kit.TextField(h, {
        id: h.id('request-field', key),
        label: name,
        value: Predicate.isString(current) ? current : '',
        onInput: (value) => withField(request, jsonName, value),
        ...Option.match(maybeHelp, {
          onNone: () => ({}),
          onSome: (helperText) => ({ helperText }),
        }),
      }),
    Number: ({ key, name, jsonName }) =>
      Kit.TextField(h, {
        id: h.id('request-field', key),
        label: name,
        type: 'number',
        value: Predicate.isNumber(current) ? globalThis.String(current) : '',
        onInput: (value) =>
          withField(request, jsonName, String.isEmpty(value) ? 0 : globalThis.Number(value)),
      }),
  })
}

/**
 * Controls generated from the request message.
 *
 * The protobuf-JSON text is the single source of truth: each control reads its value out of
 * the parsed object and writes a new object back. While the text is not a JSON object the
 * controls stand down — the raw editor is then the only sane way to fix it.
 */
const RequestFields = (
  h: H,
  model: RpcRequestModel,
  method: Summary.MethodSummary,
  request: RequestDraft
) =>
  Array.match(method.fields, {
    onEmpty: () => null,
    onNonEmpty: (fields) =>
      Option.match(parseRequestObject(request.json), {
        onNone: () =>
          h.p
            .class(`text-sm ${Kit.MUTED_TEXT_CLASS}`)
            .children('Fields are editable again once the request below is a JSON object.'),
        onSome: (requestObject) =>
          h.div.class('grid grid-cols-1 gap-4 sm:grid-cols-2').children(
            Array.map(fields, (field) =>
              h.div
                .key(field.key)
                .class('min-w-0')
                .children(FieldControl(h, model, field, requestObject))
            )
          ),
      }),
  })

const DefinitionsSection = (h: H, model: RpcRequestModel, isUrlLocked: boolean) => {
  const isLoading = model.load._tag === 'Loading'

  return h.div.class('flex flex-col gap-3').children(
    Kit.SectionLabel(h, 'Service definitions'),
    h.div.class('flex items-start gap-2').children(
      h.div.class('min-w-0 grow').children(
        Kit.TextField(h, {
          id: h.id('descriptor-set-url'),
          label: 'Descriptor set URL',
          value: model.url,
          onInput: (value) => RpcRequestMessage.UpdatedUrl({ value }),
          disabled: isUrlLocked,
          helperText: isUrlLocked
            ? 'Fixed by this deployment.'
            : 'An endpoint serving a FileDescriptorSet, binary or protobuf-JSON.',
        })
      ),
      h.div.class('pt-5').children(
        Kit.Button(h, {
          label: 'Load',
          onClick: RpcRequestMessage.ClickedLoadUrl(),
          disabled: isLoading || String.isEmpty(model.url.trim()),
        })
      )
    ),
    h.div.children(
      Kit.Button(h, {
        label: 'Load from file',
        onClick: RpcRequestMessage.ClickedLoadFile(),
        variant: 'Ghost',
        size: 'Small',
        disabled: isLoading,
      })
    ),
    Load.match(model.load, {
      Idle: () =>
        Option.match(model.maybeDefinitions, {
          onNone: () => null,
          onSome: ({ source, services }) =>
            h.p
              .class(`text-xs ${Kit.MUTED_TEXT_CLASS}`)
              .children(
                `${services.length} service${services.length === 1 ? '' : 's'} from ${source}`
              ),
        }),
      Loading: () => null,
      Failed: ({ error }) => Kit.Notice(h, error, 'Danger'),
    })
  )
}

const MethodSection = (
  h: H,
  model: RpcRequestModel,
  method: Summary.MethodSummary,
  request: RequestDraft,
  validation: Validation
) =>
  h.div.class('flex flex-col gap-3').children(
    Kit.SectionLabel(h, `Request · ${method.inputTypeName}`),
    RequestFields(h, model, method, request),
    Kit.TextArea(h, {
      id: h.id('request-json'),
      label: 'Request JSON',
      value: request.json,
      onInput: (value) => RpcRequestMessage.UpdatedRequestJson({ value }),
      helperText: 'Canonical protobuf-JSON — exactly what is sent on the channel.',
    }),
    Validation.match(validation, {
      Pending: () => null,
      Valid: () => null,
      Invalid: ({ error }) => Kit.Notice(h, error, 'Danger'),
    })
  )

const Pickers = (
  h: H,
  model: RpcRequestModel,
  definitions: Definitions,
  validation: Validation
) => {
  const maybeService = selectedServiceOf(definitions)
  const maybeCall = selectedCallOf(definitions)
  const hasNoServices = Array.isReadonlyArrayEmpty(definitions.services)

  return [
    Kit.ListboxField(h, {
      key: SERVICE_PICKER,
      label: 'Service',
      options: Array.map(definitions.services, (service) => ({
        value: service.typeName,
        label: service.typeName,
      })),
      maybeValue: Option.map(maybeService, (service) => service.typeName),
      open: isPickerOpen(model, SERVICE_PICKER),
      disabled: hasNoServices,
      ...(hasNoServices ? { helperText: 'The descriptor set declares no services.' } : {}),
      onRequestedOpen: RpcRequestMessage.RequestedOpenServiceSelect(),
      onRequestedClose: RpcRequestMessage.RequestedCloseServiceSelect(),
      onPicked: (typeName) => RpcRequestMessage.PickedServiceSelectChoice({ typeName }),
    }),
    Option.match(maybeService, {
      onNone: () => null,
      onSome: (service) =>
        Kit.ListboxField(h, {
          key: METHOD_PICKER,
          label: 'Method',
          options: Array.map(service.methods, (method) => ({
            value: method.localName,
            label: `${method.name} — ${method.modelLabel}`,
            isDisabled: !method.isSupported,
          })),
          maybeValue: Option.map(maybeCall, ({ method }) => method.localName),
          open: isPickerOpen(model, METHOD_PICKER),
          ...Option.match(maybeCall, {
            onNone: () => ({}),
            onSome: ({ method }) => ({ helperText: method.modelDescription }),
          }),
          onRequestedOpen: RpcRequestMessage.RequestedOpenMethodSelect(),
          onRequestedClose: RpcRequestMessage.RequestedCloseMethodSelect(),
          onPicked: (localName) => RpcRequestMessage.PickedMethodSelectChoice({ localName }),
        }),
    }),
    Option.match(maybeCall, {
      onNone: () => null,
      onSome: ({ method, request }) => MethodSection(h, model, method, request, validation),
    }),
  ]
}

/**
 * RPC channel request form: load a descriptor set, pick a service and a method, fill in the
 * request.
 *
 * There is no built-in service list on purpose — the console is pointed at whatever
 * definitions the server (or a local `buf build -o set.binpb`) provides, so it is not tied
 * to any one API's release cycle.
 */
export const RequestFormBody = (
  h: H,
  model: RpcRequestModel,
  validation: Validation,
  isUrlLocked: boolean
) =>
  h.div.class('flex flex-col gap-5').children(
    DefinitionsSection(h, model, isUrlLocked),
    ...Option.match(model.maybeDefinitions, {
      onNone: () => [],
      onSome: (definitions) => Pickers(h, model, definitions, validation),
    })
  )
