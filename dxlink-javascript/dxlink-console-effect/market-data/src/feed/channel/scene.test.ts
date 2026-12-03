import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator, Scene } from 'effect/ui/testing'
import { Combobox, RadioGroup, Select, Tabs } from 'effect/ui/kit'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option, Schema } from 'effect'

import { DXLinkChannelState } from '@dxfeed/dxlink-api'

import { Feed } from '../domain'
import { FeedConfigCodec } from '../request/model'
import { candleSeries } from './candles.fixture'
import {
  AddSubscription,
  ConfigureFeed,
  CopyEvents,
  RemoveSubscription,
  SetCandleSubscription,
} from './command'
import { FeedChannelNoDeps } from './component'
import { FeedChannelMessage } from './message'
import { CandleChart } from './view/candleChart'
import { FeedEventsTable, FeedEventsTableProps } from './view/eventsTable'

const subscriptionsProps = {
  channelId: '1',
  config: FeedConfigCodec.encode({ view: 'Subscriptions', feed: '', space: '' }),
}

const chartProps = {
  channelId: '2',
  config: FeedConfigCodec.encode({ view: 'Chart', feed: '', space: '' }),
}

const succeededOpen = FeedChannelMessage.SucceededOpenChannel({
  channelState: DXLinkChannelState.OPENED,
  protocolChannelId: 7,
  parameters: { contract: 'AUTO' },
})

const failure = (message: string) => ({ type: 'CONSOLE', message, time: '10:00' })

/** A FEED channel scene, with the channel opened unless `opened` is false. */
const channelScene = (props: typeof subscriptionsProps, opened = true) =>
  Effect.map(HtmlScene.make(FeedChannelNoDeps, props), (s) =>
    opened ? s.subscription(live(props), succeededOpen) : s
  )

const live = (props: typeof subscriptionsProps) => `live:"${props.channelId}"`

const report = (message: FeedChannelMessage) => (s: ChannelScene) =>
  s.subscription(live(subscriptionsProps), message)

type ChannelScene = Effect.Success<ReturnType<typeof channelScene>>

const quoteAapl = Feed.FeedSubscription.Regular({ type: 'Quote', symbol: 'AAPL' })

const quote = (bidPrice: number) => ({
  eventType: 'Quote',
  eventSymbol: 'AAPL',
  bidPrice,
  askPrice: 200,
  sequence: 9,
})

const trade = (price: number) => ({ eventType: 'Trade', eventSymbol: 'AAPL', price })

const received = (events: ReadonlyArray<Feed.FeedEvent>) =>
  FeedChannelMessage.ReceivedEvents({ events })

const symbol = HtmlLocator.label('Symbol')
const orderSource = HtmlLocator.role('combobox', { name: 'Order source' })
const eventTypes = HtmlLocator.role('combobox', { name: 'Event type' })
const addButton = HtmlLocator.role('button', { name: 'Add' })
const options = HtmlLocator.role('option')
const removeButtons = HtmlLocator.role('button', { name: /^Remove .+:/ })
const configuration = HtmlLocator.role('button', { name: 'Configuration' })

/** The `index`-th event-type field shown: one per configuration row, then the form's. */
const eventTypeAt = (s: ChannelScene, index: number) => HtmlLocator.value(s.all(eventTypes)[index])

/** The user typing `text` into the suggestion field `key`, which asks to open its list. */
const typeSuggested = (s: ChannelScene, key: string, text: string) =>
  s
    .childEmit(Combobox, key, {
      _tag: 'RequestedInputValue',
      inputValue: text,
      reason: 'input-change',
    })
    .childEmit(Combobox, key, { _tag: 'RequestedOpen', reason: 'input-change' })

/** The user picking `value` from the open list of the suggestion field `key`. */
const pickSuggested = (s: ChannelScene, key: string, value: string) =>
  s
    .childEmit(Combobox, key, { _tag: 'Picked', value, reason: 'item-press' })
    .childEmit(Combobox, key, { _tag: 'RequestedClose', reason: 'item-press' })

const pickKind = (s: ChannelScene, kind: Feed.SubscriptionKind) =>
  s.childEmit(RadioGroup, 'subscription-kind', { _tag: 'Picked', value: kind })

const selectTab = (s: ChannelScene, type: string) =>
  s.childEmit(Tabs, { _tag: 'Selected', value: type, activationDirection: 'right' })

const textsOf = (
  s: { readonly all: (locator: Locator.Locator) => ReadonlyArray<Locator.Node> },
  locator: Locator.Locator
) => s.all(locator).map((node) => Locator.textOf(node))

/** The props the channel hands its events table, or `undefined` while it draws none. */
const tablePropsOf = (s: ChannelScene): FeedEventsTableProps | undefined => {
  const tables = Scene.children(s.view, FeedEventsTable)
  assert.isAtMost(tables.length, 1)
  const props = tables[0]?.props
  if (props === undefined) {
    return undefined
  }
  // NOTE: narrowed rather than decoded, so the rows stay the very object the channel passed.
  assert.isTrue(Schema.is(FeedEventsTableProps)(props))

  return Schema.is(FeedEventsTableProps)(props) ? props : undefined
}

/**
 * The events table the channel shows, as a scene of its own: a child is a leaf of its
 * parent's scene, so what it draws is rendered from the very props the channel handed it.
 */
const shownTable = (s: ChannelScene) =>
  Effect.suspend(() => {
    const props = tablePropsOf(s)
    assert.isDefined(props, 'the channel shows no events table')

    return HtmlScene.make(FeedEventsTable, props ?? { type: '', rows: {}, negotiated: [] })
  })

const cell = (name: string) => HtmlLocator.role('cell', { name })

describe('a channel that is not opened', () => {
  it.effect('a channel being opened shows no form', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps, false)
      s.expect(HtmlLocator.role('note'))
        .toHaveText('Opening the channel…')
        .expect(symbol)
        .toBeAbsent()
        .expect(addButton)
        .toBeAbsent()
    })
  )

  it.effect('a failed open says so and offers nothing to type into', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps, false)
      s.subscription(
        live(subscriptionsProps),
        FeedChannelMessage.FailedOpenChannel({ error: failure('no connection') })
      )
        .expect(HtmlLocator.role('alert'))
        .toHaveText(/The channel could not be opened\./)
        .expect(symbol)
        .toBeAbsent()
        .expect(addButton)
        .toBeAbsent()
        .expect(HtmlLocator.role('button', { name: 'Apply configuration' }))
        .toBeAbsent()
    })
  )

  it.effect('a failed chart open draws no chart', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps, false)
      s.expect(Locator.tag(CandleChart.tag))
        .toBeAbsent()
        .subscription(
          live(chartProps),
          FeedChannelMessage.FailedOpenChannel({ error: failure('no connection') })
        )
        .expect(Locator.tag(CandleChart.tag))
        .toBeAbsent()
        .expect(HtmlLocator.role('alert'))
        .toHaveText(/The channel could not be opened\./)
        .expect(HtmlLocator.label('Candle symbol'))
        .toBeAbsent()
    })
  )

  it.effect('a channel the server closed keeps its events and drops its forms', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      report(received([quote(100)]))(s)
        .subscription(
          live(subscriptionsProps),
          FeedChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.CLOSED })
        )
        .expect(HtmlLocator.role('note'))
        .toHaveText('The channel is closed and accepts no further input.')
        .expect(symbol)
        .toBeAbsent()
        .expect(HtmlLocator.role('tab', { name: 'Quote (1)' }))
        .toExist()
      ;(yield* shownTable(s)).expect(cell('100')).toExist()
    })
  )
})

describe('the card', () => {
  it.effect('is titled by its plugin and number, and shows the opened channel in its header', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      s.expect(HtmlLocator.role('heading', { name: 'Feed #1' }))
        .toExist()
        .expect(Locator.text('Feed · subscriptions · channel #7'))
        .toExist()
        .expect(Locator.text('contract: AUTO'))
        .toExist()
        .expect(Locator.text('opened'))
        .toExist()
    })
  )

  it.effect('closing keeps the card as a record without its forms', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      s.click(HtmlLocator.role('button', { name: 'Close channel' }))
        .expect(Locator.text('closed'))
        .toExist()
        .expect(symbol)
        .toBeAbsent()
        .expect(HtmlLocator.role('heading', { name: 'Feed #1' }))
        .toExist()
    })
  )

  it.effect(
    'closing keeps the events received as a record, with no control that acts on the channel',
    () =>
      Effect.gen(function* () {
        const s = yield* channelScene(subscriptionsProps)
        report(received([quote(100), trade(55)]))(s)
          .click(HtmlLocator.role('button', { name: 'Close channel' }))
          .expect(HtmlLocator.role('note'))
          .toHaveText('The channel is closed and accepts no further input.')
          .expect(HtmlLocator.role('tab', { name: 'Quote (1)' }))
          .toExist()
          .expect(HtmlLocator.role('tab', { name: 'Trade (1)' }))
          .toExist()
          .expect(HtmlLocator.role('button', { name: 'Copy as JSON' }))
          .toExist()
          .expect(symbol)
          .toBeAbsent()
          .expect(addButton)
          .toBeAbsent()
          .expect(configuration)
          .toBeAbsent()
          .expect(HtmlLocator.role('button', { name: 'Clear all' }))
          .toBeAbsent()
          .expect(HtmlLocator.role('button', { name: 'Close channel' }))
          .toBeAbsent()
        ;(yield* shownTable(s)).expect(cell('100')).toExist()
        selectTab(s, 'Trade')
        ;(yield* shownTable(s)).expect(cell('55')).toExist()
        s.click(HtmlLocator.role('button', { name: 'Copy as JSON' }))
          .expectExact(CopyEvents.make({ text: JSON.stringify([trade(55)], null, 2) }))
          .resolve(CopyEvents, FeedChannelMessage.SucceededCopyEvents())
        assert.deepStrictEqual(s.subscriptions, [])
      })
  )
})

describe('subscriptions view', () => {
  it.effect('the configuration section expands and collapses', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      s.expect(configuration)
        .toHaveAttribute('aria-expanded', 'false')
        .click(configuration)
        .expect(configuration)
        .toHaveAttribute('aria-expanded', 'true')
        .click(configuration)
        .expect(configuration)
        .toHaveAttribute('aria-expanded', 'false')
    })
  )

  it.effect('a subscription appears in the active list once the feed accepted it', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      s.expect(Locator.text('Active subscriptions (0)'))
        .toExist()
        .expect(Locator.text('No active subscriptions.'))
        .toExist()
        .expect(addButton)
        .toBeDisabled()
        .type(symbol, 'AAPL')
        .expect(addButton)
        .toBeDisabled(false)
        .click(addButton)
        .expectExact(AddSubscription.make({ subscription: quoteAapl }))
        .expect(Locator.text('No active subscriptions.'))
        .toExist()
        .resolve(
          AddSubscription,
          FeedChannelMessage.SucceededAddSubscription({ subscription: quoteAapl })
        )
        .expect(Locator.text('Active subscriptions (1)'))
        .toExist()
        .expect(Locator.text('Quote:AAPL'))
        .toExist()
        .expect(HtmlLocator.role('button', { name: 'Remove Quote:AAPL' }))
        .toExist()
    })
  )

  it.effect('a subscription that could not be sent is not listed', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      s.type(symbol, 'AAPL')
        .click(addButton)
        .resolve(
          AddSubscription,
          FeedChannelMessage.FailedAddSubscription({
            error: failure('The channel has no live feed behind it'),
          })
        )
        .expect(Locator.text('Active subscriptions (0)'))
        .toExist()
        .expect(Locator.text('No active subscriptions.'))
        .toExist()
    })
  )

  it.effect('an indexed subscription asks for its source, and two sources are two entries', () =>
    Effect.gen(function* () {
      const fromSource = (source: string) =>
        Feed.FeedSubscription.Indexed({ type: 'Quote', symbol: 'AAPL', source })
      const s = yield* channelScene(subscriptionsProps)
      s.expect(orderSource).toBeAbsent()
      pickKind(s, 'Indexed').type(symbol, 'AAPL').expect(addButton).toBeDisabled()
      typeSuggested(s, 'subscription-source', 'NTV')
        .click(addButton)
        .expectExact(AddSubscription.make({ subscription: fromSource('NTV') }))
        .resolve(
          AddSubscription,
          FeedChannelMessage.SucceededAddSubscription({ subscription: fromSource('NTV') })
        )
      typeSuggested(s, 'subscription-source', 'DEX')
        .click(addButton)
        .resolve(
          AddSubscription,
          FeedChannelMessage.SucceededAddSubscription({ subscription: fromSource('DEX') })
        )
        .expect(Locator.text('Active subscriptions (2)'))
        .toExist()
        .expect(removeButtons)
        .toHaveCount(2)
        .click(HtmlLocator.role('button', { name: 'Remove Quote#NTV:AAPL' }))
        .resolve(
          RemoveSubscription,
          FeedChannelMessage.SucceededRemoveSubscription({ key: 'Quote#NTV:AAPL' })
        )
        .expect(Locator.text('Active subscriptions (1)'))
        .toExist()
        .expect(HtmlLocator.role('button', { name: 'Remove Quote#DEX:AAPL' }))
        .toExist()
    })
  )

  it.effect('the event type is free text that starts as Quote and suggests the known types', () =>
    Effect.gen(function* () {
      const tradeAapl = Feed.FeedSubscription.Regular({ type: 'Trade', symbol: 'AAPL' })
      const s = yield* channelScene(subscriptionsProps)
      assert.strictEqual(eventTypeAt(s, 0), 'Quote')
      s.expect(Locator.text('Event types on kb.dxfeed.com'))
        .toExist()
        .expect(HtmlLocator.role('link', { name: 'kb.dxfeed.com' }))
        .toExist()
        .expect(options)
        .toBeAbsent()
      typeSuggested(s, 'subscription-type', 'tra')
        .expect(HtmlLocator.role('option', { name: 'Trade' }))
        .toExist()
        .expect(HtmlLocator.role('option', { name: 'Quote' }))
        .toBeAbsent()
      pickSuggested(s, 'subscription-type', 'Trade').expect(options).toBeAbsent()
      assert.strictEqual(eventTypeAt(s, 0), 'Trade')
      s.type(symbol, 'AAPL')
        .click(addButton)
        .expectExact(AddSubscription.make({ subscription: tradeAapl }))
        .resolve(
          AddSubscription,
          FeedChannelMessage.SucceededAddSubscription({ subscription: tradeAapl })
        )
        .expect(symbol)
        .toHaveValue('AAPL')
      assert.strictEqual(eventTypeAt(s, 0), 'Trade')
    })
  )

  it.effect('an event type the list does not name is subscribed as typed', () =>
    Effect.gen(function* () {
      const dailyCandle = Feed.FeedSubscription.Regular({ type: 'DailyCandle', symbol: 'AAPL' })
      const s = yield* channelScene(subscriptionsProps)
      typeSuggested(s, 'subscription-type', 'DailyCandle').expect(options).toBeAbsent()
      assert.strictEqual(eventTypeAt(s, 0), 'DailyCandle')
      s.type(symbol, 'AAPL')
        .click(addButton)
        .expectExact(AddSubscription.make({ subscription: dailyCandle }))
        .resolve(
          AddSubscription,
          FeedChannelMessage.SucceededAddSubscription({ subscription: dailyCandle })
        )
        .expect(Locator.text('DailyCandle:AAPL'))
        .toExist()
    })
  )

  it.effect('a lower-case order source stays as typed, and the field keeps it after the add', () =>
    Effect.gen(function* () {
      const fromLowerCaseSource = Feed.FeedSubscription.Indexed({
        type: 'Quote',
        symbol: 'AAPL',
        source: 'ntv',
      })
      const s = yield* channelScene(subscriptionsProps)
      pickKind(s, 'Indexed')
        .expect(orderSource)
        .toHaveValue('')
        .expect(Locator.text('Order sources on kb.dxfeed.com'))
        .toExist()
        .type(symbol, 'AAPL')
      typeSuggested(s, 'subscription-source', 'ntv')
        .expect(orderSource)
        .toHaveValue('ntv')
        .click(addButton)
        .expectExact(AddSubscription.make({ subscription: fromLowerCaseSource }))
        .resolve(
          AddSubscription,
          FeedChannelMessage.SucceededAddSubscription({ subscription: fromLowerCaseSource })
        )
        .expect(orderSource)
        .toHaveValue('ntv')
        .expect(HtmlLocator.role('button', { name: 'Remove Quote#ntv:AAPL' }))
        .toExist()
    })
  )

  it.effect('an order source can be picked from the suggestions', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      pickKind(s, 'Indexed')
      typeSuggested(s, 'subscription-source', 'glb').expect(options).toHaveCount(3)
      pickSuggested(s, 'subscription-source', 'glbx').expect(orderSource).toHaveValue('glbx')
    })
  )

  it.effect('the typed order source leads the suggestions, so committing it keeps it', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      pickKind(s, 'Indexed')
      typeSuggested(s, 'subscription-source', 'ntv')
      assert.strictEqual(textsOf(s, options)[0], 'ntv')
      pickSuggested(s, 'subscription-source', 'ntv').expect(orderSource).toHaveValue('ntv')
    })
  )

  it.effect('the data format is chosen from a list and sent with the configuration', () =>
    Effect.gen(function* () {
      const dataFormat = HtmlLocator.role('combobox', { name: 'Data format' })
      const s = yield* channelScene(subscriptionsProps)
      s.click(configuration)
        .expect(dataFormat)
        .toHaveText('Server default')
        .expect(Locator.text('empty = server default'))
        .toExist()
        .childEmit(Select, 'data-format', { _tag: 'RequestedOpen', reason: 'trigger-press' })
        .expect(options)
        .toHaveCount(3)
        .expect(HtmlLocator.role('option', { name: 'Server default' }))
        .toHaveAttribute('data-selected', '')
        .childEmit(Select, 'data-format', {
          _tag: 'Picked',
          value: 'COMPACT',
          reason: 'item-press',
        })
        .childEmit(Select, 'data-format', { _tag: 'RequestedClose', reason: 'item-press' })
        .expect(options)
        .toBeAbsent()
        .expect(dataFormat)
        .toHaveText('COMPACT')
        .click(HtmlLocator.role('button', { name: 'Apply configuration' }))
        .expectExact(
          ConfigureFeed.make({
            aggregationPeriod: '',
            dataFormat: 'COMPACT',
            rows: [{ id: 1, type: 'Quote', fields: 'bidPrice, askPrice, bidSize, askSize' }],
          })
        )
        .resolve(ConfigureFeed, FeedChannelMessage.SucceededConfigureFeed())
    })
  )

  it.effect('each configuration row keeps an event type of its own', () =>
    Effect.gen(function* () {
      const fields = HtmlLocator.label('Fields (comma-separated)')
      const s = yield* channelScene(subscriptionsProps)
      s.expect(eventTypes).toHaveCount(1).click(configuration).expect(eventTypes).toHaveCount(2)
      assert.strictEqual(eventTypeAt(s, 0), 'Quote')
      s.click(HtmlLocator.role('button', { name: 'Add event type' }))
        .expect(eventTypes)
        .toHaveCount(3)
      assert.strictEqual(eventTypeAt(s, 1), '')
      typeSuggested(s, 'row-2-type', 'cand')
      pickSuggested(s, 'row-2-type', 'Candle')
      assert.strictEqual(eventTypeAt(s, 1), 'Candle')
      assert.strictEqual(eventTypeAt(s, 0), 'Quote')
      typeSuggested(s, 'row-1-type', 'MyEvent')
      assert.strictEqual(eventTypeAt(s, 0), 'MyEvent')
      assert.strictEqual(eventTypeAt(s, 1), 'Candle')
      const secondFieldsId = s.all(fields)[1]?.attrs?.['id']
      assert.isString(secondFieldsId)
      s.type(Locator.attr('id', secondFieldsId ?? ''), 'open, close')
        .click(HtmlLocator.role('button', { name: 'Apply configuration' }))
        .expectExact(
          ConfigureFeed.make({
            aggregationPeriod: '',
            dataFormat: '',
            rows: [
              { id: 1, type: 'MyEvent', fields: 'bidPrice, askPrice, bidSize, askSize' },
              { id: 2, type: 'Candle', fields: 'open, close' },
            ],
          })
        )
        .resolve(ConfigureFeed, FeedChannelMessage.SucceededConfigureFeed())
    })
  )

  it.effect('events render as columns in the field order the server negotiated', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      s.expect(
        Locator.text('No events received yet. Add a subscription to start receiving data.')
      ).toExist()
      report(
        FeedChannelMessage.ChangedAppliedConfig({
          applied: {
            maybeAggregationPeriod: Option.none(),
            dataFormat: 'COMPACT',
            eventFields: { Quote: ['eventType', 'eventSymbol', 'askPrice', 'bidPrice'] },
          },
        })
      )(s)
      report(received([quote(100)]))(s)
        .expect(HtmlLocator.role('tab', { name: 'Quote (1)' }))
        .toHaveAttribute('aria-selected', 'true')
      const table = yield* shownTable(s)
      assert.deepStrictEqual(textsOf(table, HtmlLocator.role('columnheader')), [
        'eventSymbol',
        'eventType',
        'askPrice',
        'bidPrice',
        'sequence',
      ])
      assert.deepStrictEqual(textsOf(table, HtmlLocator.role('cell')).slice(2, 4), ['200', '100'])
    })
  )

  it.effect('the subscription kind follows the choice and changes the form', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      s.expect(HtmlLocator.role('radio', { name: 'Regular', checked: true })).toExist()
      pickKind(s, 'TimeSeries')
        .expect(HtmlLocator.role('radio', { name: 'Time series', checked: true }))
        .toExist()
        .expect(HtmlLocator.role('radio', { name: 'Regular', checked: false }))
        .toExist()
        .expect(HtmlLocator.label('From time'))
        .toExist()
      pickKind(s, 'Indexed')
        .expect(HtmlLocator.role('radio', { name: 'Indexed', checked: true }))
        .toExist()
        .expect(orderSource)
        .toExist()
        .expect(HtmlLocator.label('From time'))
        .toBeAbsent()
    })
  )

  it.effect('each event type with rows has a tab, and the selected one shows its rows', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      report(received([quote(100), trade(55)]))(s)
      assert.deepStrictEqual(textsOf(s, HtmlLocator.role('tab')), ['Quote (1)', 'Trade (1)'])
      s.expect(HtmlLocator.role('tab', { name: 'Quote (1)' }))
        .toHaveAttribute('aria-selected', 'true')
        .expect(HtmlLocator.role('tabpanel', { name: 'Quote (1)' }))
        .toExist()
      ;(yield* shownTable(s)).expect(cell('100')).toExist()
      selectTab(s, 'Trade')
        .expect(HtmlLocator.role('tab', { name: 'Trade (1)' }))
        .toHaveAttribute('aria-selected', 'true')
        .expect(HtmlLocator.role('tab', { name: 'Quote (1)' }))
        .toHaveAttribute('aria-selected', 'false')
        .expect(HtmlLocator.role('tabpanel', { name: 'Trade (1)' }))
        .toExist()
      ;(yield* shownTable(s)).expect(cell('55')).toExist().expect(cell('100')).toBeAbsent()
      assert.strictEqual(tablePropsOf(s)?.type, 'Trade')
    })
  )

  it.effect(
    'when the selected event type has no rows left, the first remaining type is shown',
    () =>
      Effect.gen(function* () {
        const s = yield* channelScene(subscriptionsProps)
        report(received([quote(100), trade(55)]))(s)
        selectTab(s, 'Trade')
          .click(HtmlLocator.role('button', { name: 'Pause' }))
          .click(HtmlLocator.role('button', { name: 'Clear' }))
        report(received([quote(101)]))(s)
          .click(HtmlLocator.role('button', { name: 'Resume' }))
          .expect(HtmlLocator.role('tab'))
          .toHaveCount(1)
          .expect(HtmlLocator.role('tab', { name: 'Quote (1)' }))
          .toHaveAttribute('aria-selected', 'true')
        ;(yield* shownTable(s)).expect(cell('101')).toExist()
      })
  )

  it.effect('a paused table keeps its rows until it resumes', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      report(received([quote(100)]))(s)
        .click(HtmlLocator.role('button', { name: 'Pause' }))
        .expect(HtmlLocator.role('button', { name: 'Resume' }))
        .toExist()
      report(received([quote(101)]))(s)
      const frozen = tablePropsOf(s)
      ;(yield* shownTable(s)).expect(cell('100')).toExist().expect(cell('101')).toBeAbsent()
      report(received([quote(102)]))(s)
      // NOTE: while paused the table is handed the frozen rows themselves, so it is not
      // drawn again however many events arrive underneath.
      assert.strictEqual(tablePropsOf(s)?.rows, frozen?.rows)
      s.click(HtmlLocator.role('button', { name: 'Resume' }))
        .expect(HtmlLocator.role('button', { name: 'Pause' }))
        .toExist()
      ;(yield* shownTable(s)).expect(cell('102')).toExist().expect(cell('100')).toBeAbsent()
    })
  )

  it.effect('clearing a paused table empties it at once, and it can still be resumed', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      report(received([quote(100)]))(s)
        .click(HtmlLocator.role('button', { name: 'Pause' }))
        .click(HtmlLocator.role('button', { name: 'Clear' }))
        .expect(HtmlLocator.role('tab', { name: 'Quote (1)' }))
        .toBeAbsent()
        .expect(Locator.text('Paused. Events received meanwhile are shown when the table resumes.'))
        .toExist()
      assert.isUndefined(tablePropsOf(s))
      report(received([quote(102)]))(s)
      assert.isUndefined(tablePropsOf(s))
      s.click(HtmlLocator.role('button', { name: 'Resume' }))
      ;(yield* shownTable(s)).expect(cell('102')).toExist().expect(cell('100')).toBeAbsent()
    })
  )

  it.effect('clearing a live table empties it', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      report(received([quote(100)]))(s)
        .click(HtmlLocator.role('button', { name: 'Clear' }))
        .expect(Locator.text('No events received yet. Add a subscription to start receiving data.'))
        .toExist()
    })
  )

  it.effect('a broad subscription is counted whole, and the table is handed every row', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      const many = Array.from({ length: 501 }, (_, index) => ({
        eventType: 'Quote',
        eventSymbol: `S${index}`,
      }))
      report(received(many))(s)
        .expect(HtmlLocator.role('tab', { name: 'Quote (501)' }))
        .toExist()
        .expect(Locator.text('Showing the first', { exact: false }))
        .toBeAbsent()
      assert.strictEqual(globalThis.Object.keys(tablePropsOf(s)?.rows ?? {}).length, 501)
      ;(yield* shownTable(s))
        .expect(HtmlLocator.role('table'))
        .toHaveAttribute('aria-rowcount', '502')
    })
  )

  it.effect('copying a broad subscription hands every row to the clipboard', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      const many = Array.from({ length: 501 }, (_, index) => ({
        eventType: 'Quote',
        eventSymbol: `S${index}`,
      }))
      report(received(many))(s)
        .click(HtmlLocator.role('button', { name: 'Copy as JSON' }))
        .expectExact(CopyEvents.make({ text: JSON.stringify(many, null, 2) }))
        .resolve(CopyEvents, FeedChannelMessage.SucceededCopyEvents())
    })
  )

  it.effect('copying hands the shown rows to the clipboard', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(subscriptionsProps)
      report(received([quote(100)]))(s)
        .click(HtmlLocator.role('button', { name: 'Copy as JSON' }))
        .expectExact(CopyEvents.make({ text: JSON.stringify([quote(100)], null, 2) }))
        .resolve(CopyEvents, FeedChannelMessage.SucceededCopyEvents())
    })
  )
})

describe('candle chart view', () => {
  const subscribeButton = HtmlLocator.role('button', { name: 'Subscribe' })

  it.effect('an opened chart waits for a subscription', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps)
      s.expect(Locator.text('Set a subscription to load candles.'))
        .toExist()
        .expect(Locator.text('Subscribe to load candles.'))
        .toExist()
        .expect(HtmlLocator.label('Candle symbol'))
        .toHaveValue('AAPL{=d}')
        .expect(subscribeButton)
        .toBeDisabled(false)
    })
  )

  it.effect('subscribing loads candles and then counts them', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps)
      s.click(subscribeButton)
        .expectExact(
          SetCandleSubscription.make({
            generation: 1,
            subscription: { symbol: 'AAPL{=d}', fromTime: 0 },
          })
        )
        .resolve(
          SetCandleSubscription,
          FeedChannelMessage.SucceededSetCandleSubscription({ generation: 1 })
        )
        .expect(Locator.text('AAPL{=d} · 0 candles'))
        .toExist()
        .expect(Locator.text('Loading candles…'))
        .toExist()
        .subscription(
          live(chartProps),
          FeedChannelMessage.ReceivedCandles({ generation: 1, candles: candleSeries(1) })
        )
        .expect(Locator.text('AAPL{=d} · 1 candle'))
        .toExist()
        .expect(Locator.text('Loading candles…'))
        .toBeAbsent()
    })
  )

  it.effect('a count that belongs to the previous subscription is not shown for the next', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps)
      s.click(subscribeButton)
        .resolve(
          SetCandleSubscription,
          FeedChannelMessage.SucceededSetCandleSubscription({ generation: 1 })
        )
        .type(HtmlLocator.label('Candle symbol'), 'MSFT{=d}')
        .click(subscribeButton)
        .resolve(
          SetCandleSubscription,
          FeedChannelMessage.SucceededSetCandleSubscription({ generation: 2 })
        )
        .subscription(
          live(chartProps),
          FeedChannelMessage.ReceivedCandles({ generation: 1, candles: candleSeries(2) })
        )
        .expect(Locator.text('MSFT{=d} · 0 candles'))
        .toExist()
        .expect(Locator.text('Loading candles…'))
        .toExist()
    })
  )

  it.effect('a subscription that could not be set leaves the chart waiting for one', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps)
      s.click(subscribeButton)
        .resolve(
          SetCandleSubscription,
          FeedChannelMessage.FailedSetCandleSubscription({
            generation: 1,
            error: failure('set threw'),
          })
        )
        .expect(Locator.text('Set a subscription to load candles.'))
        .toExist()
    })
  )

  it.effect('an empty symbol cannot be subscribed', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps)
      s.type(HtmlLocator.label('Candle symbol'), ' ').expect(subscribeButton).toBeDisabled()
    })
  )

  it.effect('the chart is handed the series of the active subscription', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps)
      s.click(subscribeButton)
        .resolve(
          SetCandleSubscription,
          FeedChannelMessage.SucceededSetCandleSubscription({ generation: 1 })
        )
        .subscription(
          live(chartProps),
          FeedChannelMessage.ReceivedCandles({ generation: 1, candles: candleSeries(2) })
        )
      const chart = s.get(Locator.tag(CandleChart.tag))
      assert.deepStrictEqual(chart.props?.['series'], {
        generation: 1,
        subscription: { symbol: 'AAPL{=d}', fromTime: 0 },
        candles: candleSeries(2),
      })
    })
  )

  it.effect('a chart that could not be built says why', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps)
      s.fireElement(CandleChart, Locator.tag(CandleChart.tag), 'chart-failure', {
        generation: 0,
        reason: 'canvas unavailable',
      })
        .expect(HtmlLocator.role('alert'))
        .toHaveText('canvas unavailable')
    })
  )

  it.effect('a drawing failure is shown over the chart', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps)
      s.click(subscribeButton)
        .resolve(
          SetCandleSubscription,
          FeedChannelMessage.SucceededSetCandleSubscription({ generation: 1 })
        )
        .fireElement(CandleChart, Locator.tag(CandleChart.tag), 'chart-failure', {
          generation: 1,
          reason: 'bad candle',
        })
        .expect(HtmlLocator.role('alert'))
        .toHaveText('bad candle')
    })
  )

  it.effect('a chart the server closed keeps its chart and drops its form', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps)
      s.subscription(
        live(chartProps),
        FeedChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.CLOSED })
      )
        .expect(HtmlLocator.role('note'))
        .toHaveText('The channel is closed and accepts no further input.')
        .expect(HtmlLocator.label('Candle symbol'))
        .toBeAbsent()
        .expect(subscribeButton)
        .toBeAbsent()
        .expect(Locator.tag(CandleChart.tag))
        .toExist()
        .expect(Locator.text('No candle subscription was set.'))
        .toExist()
    })
  )

  it.effect('closing a chart card keeps the candles it drew, with no form to ask for others', () =>
    Effect.gen(function* () {
      const s = yield* channelScene(chartProps)
      s.click(subscribeButton)
        .resolve(
          SetCandleSubscription,
          FeedChannelMessage.SucceededSetCandleSubscription({ generation: 1 })
        )
        .subscription(
          live(chartProps),
          FeedChannelMessage.ReceivedCandles({ generation: 1, candles: candleSeries(2) })
        )
        .click(HtmlLocator.role('button', { name: 'Close channel' }))
        .expect(Locator.text('closed', { exact: true }))
        .toExist()
        .expect(HtmlLocator.role('note'))
        .toHaveText('The channel is closed and accepts no further input.')
        .expect(Locator.text('AAPL{=d} · 2 candles'))
        .toExist()
        .expect(subscribeButton)
        .toBeAbsent()
        .expect(HtmlLocator.label('Candle symbol'))
        .toBeAbsent()
      assert.deepStrictEqual(s.get(Locator.tag(CandleChart.tag)).props?.['series'], {
        generation: 1,
        subscription: { symbol: 'AAPL{=d}', fromTime: 0 },
        candles: candleSeries(2),
      })
      s.click(HtmlLocator.role('button', { name: 'Collapse' }))
        .click(HtmlLocator.role('button', { name: 'Expand' }))
        .expect(Locator.text('AAPL{=d} · 2 candles'))
        .toExist()
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )
})
