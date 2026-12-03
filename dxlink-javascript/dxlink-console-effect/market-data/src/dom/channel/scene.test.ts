import type { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { DXLinkChannelState } from '@dxfeed/dxlink-api'

import { ConfigureDomChannel } from './command'
import { DomChannelNoDeps } from './component'
import { openedModel, openingModel, props, withSnapshot } from './channel.fixture'
import { DomChannelMessage } from './message'
import { Lifecycle } from './model'

const withBookModel = withSnapshot(openedModel, {
  time: 1,
  bids: [
    { price: 99, maybeSize: Option.some(10) },
    { price: 100, maybeSize: Option.none() },
  ],
  asks: [
    { price: 102, maybeSize: Option.some(30) },
    { price: 101, maybeSize: Option.some(20) },
  ],
})

const failedModel = { ...openingModel, lifecycle: Lifecycle.FailedToOpen() }

const configuration = HtmlLocator.role('button', { name: 'Configuration' })
const apply = HtmlLocator.role('button', { name: 'Apply configuration' })
const depthLimit = HtmlLocator.label('Depth limit')
const bids = HtmlLocator.role('table', { name: 'Bids' })
const asks = HtmlLocator.role('table', { name: 'Asks' })

const textsInside = (
  s: { readonly all: (locator: Locator.Locator) => ReadonlyArray<Locator.Node> },
  table: Locator.Locator,
  role: Html.AriaRole
): ReadonlyArray<string> =>
  s.all(Locator.inside(table, HtmlLocator.role(role))).map((node) => Locator.textOf(node).trim())

describe('channel', () => {
  it.effect('the card names the channel and what it streams', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomChannelNoDeps, props)
      s.given(openedModel)
        .expect(HtmlLocator.role('region', { name: 'DOM #7' }))
        .toExist()
        .expect(Locator.text('DOM · AAPL · channel #3', { exact: true }))
        .toExist()
        .expect(Locator.text('streaming', { exact: true }))
        .toExist()
        .expect(Locator.text('sources: ntv, glbx', { exact: true }))
        .toExist()
    })
  )

  it.effect('an opening channel shows neither the form nor the book', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomChannelNoDeps, props)
      s.expect(HtmlLocator.role('note'))
        .toHaveText('Opening the channel…')
        .expect(apply)
        .toBeAbsent()
        .expect(depthLimit)
        .toBeAbsent()
        .expect(HtmlLocator.role('heading', { name: 'Order book' }))
        .toBeAbsent()
    })
  )

  it.effect('an opened channel shows the form, what the server applied, and waits for a book', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomChannelNoDeps, props)
      s.given(openedModel)
        .click(configuration)
        .expect(HtmlLocator.label('Aggregation period, s'))
        .toHaveValue('')
        .expect(depthLimit)
        .toHaveValue('')
        .expect(HtmlLocator.label('Accept order fields (comma-separated)'))
        .toHaveValue('price, size')
        .expect(HtmlLocator.role('heading', { name: 'Applied by server' }))
        .toExist()
        .expect(Locator.text('1 s', { exact: true }))
        .toExist()
        .expect(Locator.text('FULL', { exact: true }))
        .toExist()
        .expect(Locator.text('price', { exact: true }))
        .toExist()
        .expect(Locator.text('size', { exact: true }))
        .toExist()
        .expect(Locator.text('Waiting for the first snapshot…'))
        .toExist()
        .expect(bids)
        .toBeAbsent()
    })
  )

  it.effect(
    'the Configuration section starts collapsed, and opens and collapses on its heading',
    () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DomChannelNoDeps, props)
        s.given(openedModel)
          .expect(configuration)
          .toHaveAttribute('aria-expanded', 'false')
          .click(configuration)
          .expect(configuration)
          .toHaveAttribute('aria-expanded', 'true')
          .type(depthLimit, '5')
          .click(configuration)
          .expect(configuration)
          .toHaveAttribute('aria-expanded', 'false')
          .click(configuration)
          .expect(depthLimit)
          .toHaveValue('5')
      })
  )

  it.effect('applying sends the typed configuration of the opened channel', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomChannelNoDeps, props)
      s.given(openedModel)
        .click(configuration)
        .type(depthLimit, '5')
        .expect(depthLimit)
        .toHaveValue('5')
        .click(apply)
        .expectExact(
          ConfigureDomChannel.make({
            maybeAggregationPeriod: Option.none(),
            maybeDepthLimit: Option.some(5),
            maybeOrderFields: Option.some(['price', 'size']),
          })
        )
        .resolve(ConfigureDomChannel, DomChannelMessage.SucceededConfigureDomChannel())
        .expect(depthLimit)
        .toHaveValue('5')
    })
  )

  it.effect('a snapshot is the ladder: best levels first, a missing size as a dash', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomChannelNoDeps, props)
      s.given(withBookModel).expect(Locator.text('Waiting for the first snapshot…')).toBeAbsent()

      assert.deepStrictEqual(textsInside(s, bids, 'columnheader'), ['Bid size', 'Bid'])
      assert.deepStrictEqual(textsInside(s, bids, 'cell'), ['—', '100', '10', '99'])
      assert.deepStrictEqual(textsInside(s, asks, 'columnheader'), ['Ask', 'Ask size'])
      assert.deepStrictEqual(textsInside(s, asks, 'cell'), ['101', '20', '102', '30'])
    })
  )

  it.effect('a snapshot with no levels on either side is an empty book', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomChannelNoDeps, props)
      s.given(withSnapshot(openedModel, { time: 1, bids: [], asks: [] }))
        .expect(Locator.text('Empty book.', { exact: true }))
        .toExist()
        .expect(bids)
        .toBeAbsent()
    })
  )

  it.effect('a channel that failed to open says so and offers no form', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomChannelNoDeps, props)
      s.given(failedModel)
        .expect(HtmlLocator.role('alert'))
        .toHaveText('The channel could not be opened. See the errors of this channel.')
        .expect(apply)
        .toBeAbsent()
        .expect(HtmlLocator.role('heading', { name: 'Order book' }))
        .toBeAbsent()
    })
  )

  it.effect('server closure keeps the final book readable and removes the configuration form', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomChannelNoDeps, props)
      s.given(withBookModel)
        .subscription(
          'live:"7"',
          DomChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.CLOSED })
        )
        .expect(HtmlLocator.role('note'))
        .toHaveText('The channel is closed.')
        .expect(apply)
        .toBeAbsent()
        .expect(bids)
        .toExist()
    })
  )

  it.effect('a closed card keeps its last book as a record, with no form to act on', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomChannelNoDeps, props)
      s.given(withBookModel)
        .click(HtmlLocator.role('button', { name: 'Close channel' }))
        .expect(Locator.text('closed', { exact: true }))
        .toExist()
        .expect(Locator.text('DOM · AAPL · channel #3', { exact: true }))
        .toExist()
        .expect(HtmlLocator.role('note'))
        .toHaveText('The channel is closed.')
        .expect(bids)
        .toExist()
        .expect(Locator.text('Last update', { exact: false }))
        .toExist()
        .expect(configuration)
        .toBeAbsent()
        .expect(apply)
        .toBeAbsent()
        .expect(depthLimit)
        .toBeAbsent()
        .expect(HtmlLocator.role('button', { name: 'Close channel' }))
        .toBeAbsent()
      assert.deepStrictEqual(textsInside(s, bids, 'cell'), ['—', '100', '10', '99'])
      assert.deepStrictEqual(textsInside(s, asks, 'cell'), ['101', '20', '102', '30'])
    })
  )

  it.effect('a closed card still collapses and expands, and keeps its book through it', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomChannelNoDeps, props)
      s.given(withBookModel)
        .click(HtmlLocator.role('button', { name: 'Close channel' }))
        .click(HtmlLocator.role('button', { name: 'Collapse' }))
        .expect(HtmlLocator.role('button', { name: 'Expand' }))
        .toExist()
        .click(HtmlLocator.role('button', { name: 'Expand' }))
        .expect(bids)
        .toExist()
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )
})
