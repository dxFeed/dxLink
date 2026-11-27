import { UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Option, Schema } from 'effect'

import { ComboboxField, ListboxField, type ListboxOption } from './kit/fields'

/*
 * The smallest component that owns one `Kit.ListboxField` and one `Kit.ComboboxField` the way
 * a channel package does: the value and the open flag of each in its Model, and a message for
 * each request. It stands in for a real form wherever the two Kit fields are under test.
 */

export const Kind = Schema.Literals(['Quote', 'Trade', 'Candle'])
export type Kind = typeof Kind.Type

export const KIND_OPTIONS: ReadonlyArray<ListboxOption<Kind>> = [
  { value: 'Quote', label: 'Quote events' },
  { value: 'Trade', label: 'Trade events' },
  { value: 'Candle', label: 'Candle events', isDisabled: true },
]

export const SYMBOL_SUGGESTIONS: ReadonlyArray<string> = ['AAPL', 'AMZN', 'MSFT']

export const KitFixtureModel = Schema.Struct({
  maybeKind: Schema.Option(Kind),
  isKindOpen: Schema.Boolean,
  symbol: Schema.String,
  isSymbolOpen: Schema.Boolean,
})
export type KitFixtureModel = typeof KitFixtureModel.Type

export const KitFixtureMessage = UiSchema.TaggedEnum({
  RequestedOpenKindSelect: {},
  RequestedCloseKindSelect: {},
  PickedKindSelectChoice: { kind: Kind },
  UpdatedSymbol: { text: Schema.String },
  RequestedOpenSymbolCombobox: {},
  RequestedCloseSymbolCombobox: {},
})

export const initialKitFixtureModel: KitFixtureModel = {
  maybeKind: Option.none(),
  isKindOpen: false,
  symbol: '',
  isSymbolOpen: false,
}

export const KitFixture = Html.component({
  name: 'KitFixture',
  model: KitFixtureModel,
  message: KitFixtureMessage,
}).make({
  init: () => initialKitFixtureModel,
  update: {
    RequestedOpenKindSelect: ($) => $.evolve({ isKindOpen: true }),
    RequestedCloseKindSelect: ($) => $.evolve({ isKindOpen: false }),
    PickedKindSelectChoice: ($, { kind }) => $.evolve({ maybeKind: Option.some(kind) }),
    UpdatedSymbol: ($, { text }) => $.evolve({ symbol: text }),
    RequestedOpenSymbolCombobox: ($) => $.evolve({ isSymbolOpen: true }),
    RequestedCloseSymbolCombobox: ($) => $.evolve({ isSymbolOpen: false }),
  },
  view: (h, model) =>
    h.div(
      ListboxField(h, {
        key: 'kind',
        label: 'Kind',
        options: KIND_OPTIONS,
        maybeValue: model.maybeKind,
        open: model.isKindOpen,
        placeholder: 'Choose a kind',
        helperText: 'What the channel subscribes to.',
        onRequestedOpen: KitFixtureMessage.RequestedOpenKindSelect(),
        onRequestedClose: KitFixtureMessage.RequestedCloseKindSelect(),
        onPicked: (kind) => KitFixtureMessage.PickedKindSelectChoice({ kind }),
      }),
      ComboboxField(h, {
        key: 'symbol',
        label: 'Symbol',
        text: model.symbol,
        open: model.isSymbolOpen,
        suggestions: SYMBOL_SUGGESTIONS,
        placeholder: 'AAPL',
        helper: [
          'Any symbol, see ',
          h.a.attr('href', 'https://example.test/symbols').children('the symbol guide'),
          '.',
        ],
        onInput: (text) => KitFixtureMessage.UpdatedSymbol({ text }),
        onRequestedOpen: KitFixtureMessage.RequestedOpenSymbolCombobox(),
        onRequestedClose: KitFixtureMessage.RequestedCloseSymbolCombobox(),
      })
    ),
})
