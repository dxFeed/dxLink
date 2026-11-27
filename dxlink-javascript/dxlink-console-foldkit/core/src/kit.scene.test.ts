import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import { Locator } from '@effect/ui/testing'
import { Combobox, Select } from '@effect/ui-kit'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { filterSuggestions } from './kit/fields'
import { KitFixture, type KitFixtureModel, SYMBOL_SUGGESTIONS } from './kit.fixture'

const options = HtmlLocator.role('option')

describe('ListboxField', () => {
  const trigger = HtmlLocator.role('combobox', { name: 'Kind' })

  it.effect(
    'the label names the button, which shows the placeholder until something is chosen',
    () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(KitFixture, {})
        s.expect(trigger)
          .toHaveText('Choose a kind')
          .expect(trigger)
          .toHaveAttribute('aria-expanded', 'false')
          .expect(Locator.text('What the channel subscribes to.'))
          .toExist()
          .expect(options)
          .toBeAbsent()
          .expect(trigger)
          .toHaveAttribute('aria-describedby', /description-kind$/)
      })
  )

  it.effect('opens a list of the options when its Select asks, and takes the one picked', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(KitFixture, {})
      s.childEmit(Select, 'kind', { _tag: 'RequestedOpen', reason: 'trigger-press' })
        .expect(trigger)
        .toHaveAttribute('aria-expanded', 'true')
        .expect(options)
        .toHaveCount(3)
        .expect(HtmlLocator.role('option', { name: 'Candle events' }))
        .toHaveAttribute('data-disabled', '')
        .childEmit(Select, 'kind', { _tag: 'Picked', value: 'Trade', reason: 'item-press' })
        .childEmit(Select, 'kind', { _tag: 'RequestedClose', reason: 'item-press' })
        .expect(options)
        .toBeAbsent()
        .expect(trigger)
        .toHaveText('Trade events')
    })
  )

  it.effect('marks the chosen option when the list is opened again', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(KitFixture, {})
      s.given((model: KitFixtureModel) => ({
        ...model,
        maybeKind: Option.some('Quote' as const),
        isKindOpen: true,
      }))
        .expect(HtmlLocator.role('option', { name: 'Quote events' }))
        .toHaveAttribute('data-selected', '')
        .expect(HtmlLocator.role('option', { name: 'Trade events' }))
        .toHaveAttribute('data-selected', false)
    })
  )
})

describe('ComboboxField', () => {
  const input = HtmlLocator.role('combobox', { name: 'Symbol' })

  it.effect('is a labelled input with its help line', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(KitFixture, {})
      s.expect(input)
        .toHaveValue('')
        .expect(input)
        .toHaveAttribute('placeholder', 'AAPL')
        .expect(Locator.text('Any symbol, see ', { exact: false }))
        .toExist()
        .expect(HtmlLocator.role('link', { name: 'the symbol guide' }))
        .toExist()
        .expect(options)
        .toBeAbsent()
    })
  )

  it.effect('typing narrows the suggestions, and picking one writes it into the input', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(KitFixture, {})
      s.childEmit(Combobox, 'symbol', {
        _tag: 'RequestedInputValue',
        inputValue: 'a',
        reason: 'input-change',
      })
        .childEmit(Combobox, 'symbol', { _tag: 'RequestedOpen', reason: 'input-change' })
        .expect(options)
        .toHaveCount(3)
        .expect(HtmlLocator.role('option', { name: 'MSFT' }))
        .toBeAbsent()
        .childEmit(Combobox, 'symbol', { _tag: 'Picked', value: 'AMZN', reason: 'item-press' })
        .childEmit(Combobox, 'symbol', { _tag: 'RequestedClose', reason: 'item-press' })
        .expect(options)
        .toBeAbsent()
        .expect(input)
        .toHaveValue('AMZN')
    })
  )

  it.effect('text that matches no suggestion stays as typed, and opens no list', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(KitFixture, {})
      s.childEmit(Combobox, 'symbol', {
        _tag: 'RequestedInputValue',
        inputValue: 'EUR/USD',
        reason: 'input-change',
      })
        .childEmit(Combobox, 'symbol', { _tag: 'RequestedOpen', reason: 'input-change' })
        .expect(options)
        .toBeAbsent()
        .expect(input)
        .toHaveValue('EUR/USD')
    })
  )
})

describe('filterSuggestions', () => {
  it('offers everything for an empty field', () => {
    assert.deepStrictEqual(filterSuggestions(SYMBOL_SUGGESTIONS, ''), SYMBOL_SUGGESTIONS)
  })

  it('puts what is typed first, so committing the first item never changes it', () => {
    assert.deepStrictEqual(filterSuggestions(SYMBOL_SUGGESTIONS, 'ms'), ['ms', 'MSFT'])
    assert.deepStrictEqual(filterSuggestions(SYMBOL_SUGGESTIONS, ' a '), [' a ', 'AAPL', 'AMZN'])
  })

  it('offers nothing for text no suggestion contains', () => {
    assert.deepStrictEqual(filterSuggestions(SYMBOL_SUGGESTIONS, 'zz'), [])
  })

  it('follows an exact pick with every other suggestion', () => {
    assert.deepStrictEqual(filterSuggestions(SYMBOL_SUGGESTIONS, 'MSFT'), [
      'MSFT',
      ...SYMBOL_SUGGESTIONS.filter((symbol) => symbol !== 'MSFT'),
    ])
  })
})
