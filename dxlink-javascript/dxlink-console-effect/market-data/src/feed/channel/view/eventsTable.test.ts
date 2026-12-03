import { Virtualizer } from 'effect/ui'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { VirtualList } from 'effect/ui/kit'
import { Locator } from 'effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'

import { Feed } from '../../domain'
import { FeedEventsTable, eventsListProps } from './eventsTable'

const quotes = (count: number) =>
  Feed.upsertEvents(
    {},
    Array.from({ length: count }, (_, index) => ({
      eventType: 'Quote',
      eventSymbol: `S${index}`,
      bidPrice: index,
    }))
  )['Quote'] ?? {}

const texts = (
  s: { readonly all: (locator: Locator.Locator) => ReadonlyArray<Locator.Node> },
  locator: Locator.Locator
) => s.all(locator).map((node) => Locator.textOf(node).trim())

const symbolCell = (symbol: string) => HtmlLocator.role('cell', { name: symbol })

describe('FeedEventsTable', () => {
  it.effect('draws a column per field in the negotiated order and a row per key', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(FeedEventsTable, {
        type: 'Quote',
        rows: quotes(2),
        negotiated: ['eventType', 'bidPrice', 'eventSymbol'],
      })

      assert.deepStrictEqual(texts(s, HtmlLocator.role('columnheader')), [
        'eventSymbol',
        'eventType',
        'bidPrice',
      ])
      assert.deepStrictEqual(texts(s, HtmlLocator.role('cell')), [
        'S0',
        'Quote',
        '0',
        'S1',
        'Quote',
        '1',
      ])
      s.expect(Locator.attr('data-key', 'S1'))
        .toHaveAttribute('aria-rowindex', '3')
        .expect(HtmlLocator.role('table'))
        .toHaveAttribute('aria-rowcount', '3')
    })
  )

  it.effect('the header is the first row of the table, and the rows count after it', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(FeedEventsTable, {
        type: 'Quote',
        rows: quotes(1),
        negotiated: [],
      })

      s.expect(Locator.inside(HtmlLocator.role('rowgroup'), Locator.attr('aria-rowindex', '1')))
        .toExist()
        .expect(Locator.attr('data-key', 'S0'))
        .toHaveAttribute('aria-rowindex', '2')
    })
  )

  it.effect('draws the rows near the visible part, not all of a broad subscription at once', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(FeedEventsTable, {
        type: 'Quote',
        rows: quotes(600),
        negotiated: [],
      })

      s.expect(HtmlLocator.role('table'))
        .toHaveAttribute('aria-rowcount', '601')
        .expect(symbolCell('S0'))
        .toExist()
        .expect(symbolCell('S599'))
        .toBeAbsent()
    })
  )

  it.effect('rows past the first 500 are reachable by scrolling', () =>
    Effect.gen(function* () {
      const rows = quotes(600)
      const keys = Object.keys(rows)
      const props = eventsListProps('Quote', keys)
      const rowHeight = props.itemSize
      // Where the list is once scrolled to its end, as its mount would report it.
      const scrolled = Virtualizer.update(
        Virtualizer.init(props),
        props,
        Virtualizer.Message.MovedViewport({
          start: 590 * rowHeight,
          height: 10 * rowHeight,
          anchor: { index: 590, key: 'S590', offset: 0 },
          atStart: false,
          atEnd: true,
          overflowing: true,
          length: 600 * rowHeight,
          scrolled: null,
        })
      ).model

      const s = yield* HtmlScene.make(FeedEventsTable, { type: 'Quote', rows, negotiated: [] })
      s.givenChild(VirtualList, scrolled)
        .expect(symbolCell('S599'))
        .toExist()
        .expect(symbolCell('S550'))
        .toBeAbsent()
        .expect(Locator.attr('data-key', 'S599'))
        .toHaveAttribute('aria-rowindex', '601')
    })
  )
})
