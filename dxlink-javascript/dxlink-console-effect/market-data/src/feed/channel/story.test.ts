import { Story } from '@effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { DXLinkChannelState } from '@dxfeed/dxlink-api'
import { ChannelCard, type Tone } from '@dxfeed/dxlink-console-effect-core'

import { Feed } from '../domain'
import { FeedConfigCodec } from '../request/model'
import { candleSeries } from './candles.fixture'
import {
  AddSubscription,
  ClearSubscriptions,
  ConfigureFeed,
  CopyEvents,
  RemoveSubscription,
  SetCandleSubscription,
} from './command'
import { FeedChannelNoDeps } from './component'
import { FeedChannelMessage } from './message'
import { type FeedChannelModel, Lifecycle } from './model'
import { summarize } from './summary'
import { activeEventType, close, displayedEvents } from './update'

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

/** A FEED channel story, with the channel opened unless `opened` is false. */
const channelStory = (props: typeof subscriptionsProps, opened = true) =>
  Effect.map(Story.make(FeedChannelNoDeps, props), (s) =>
    opened ? s.subscription(`live:"${props.channelId}"`, succeededOpen) : s
  )

const status = (label: string, tone: Tone) => Option.some({ label, tone })

const failure = (text: string) => ({ type: 'CONSOLE', message: text, time: '10:00' })

const subscriptionsOf = (next: FeedChannelModel) =>
  next.view._tag === 'Subscriptions' ? next.view.state.subscriptions : []

const errorMessagesOf = (next: FeedChannelModel) =>
  next.errorLog.errors.map((error) => error.message)

const order = (source: string) =>
  Feed.FeedSubscription.Indexed({ type: 'Order', symbol: 'AAPL', source })

type ChannelStory = Effect.Success<ReturnType<typeof channelStory>>

const submitOrder = (s: ChannelStory, source: string) =>
  s
    .send(FeedChannelMessage.PickedSubscriptionKind({ kind: 'Indexed' }))
    .send(FeedChannelMessage.UpdatedSubscriptionType({ value: 'Order' }))
    .send(FeedChannelMessage.UpdatedSubscriptionSymbol({ value: ' AAPL ' }))
    .send(FeedChannelMessage.UpdatedSubscriptionSource({ value: source }))
    .send(FeedChannelMessage.SubmittedSubscription())

const addOrder = (s: ChannelStory, source: string) =>
  submitOrder(s, source).resolve(
    AddSubscription,
    FeedChannelMessage.SucceededAddSubscription({ subscription: order(source) })
  )

describe('lifecycle', () => {
  it.effect(
    'a channel starts out opening in an open card, keeps its config and runs its live side',
    () =>
      Effect.gen(function* () {
        const s = yield* Story.make(FeedChannelNoDeps, {
          channelId: '1',
          config: FeedConfigCodec.encode({ view: 'Chart', feed: 'f', space: 's' }),
        })
        assert.deepStrictEqual(
          s.model.maybeConfig,
          Option.some({ view: 'Chart', feed: 'f', space: 's' })
        )
        assert.deepStrictEqual(s.model.lifecycle, Lifecycle.Opening())
        assert.strictEqual(s.model.view._tag, 'Chart')
        assert.deepStrictEqual(
          s.model.card,
          ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })
        )
        assert.deepStrictEqual(s.subscriptions, ['live:"1"'])
        s.expectNone()
      })
  )

  it.effect(
    'a config that cannot be read is held as None, for the live side to report as a failed open',
    () =>
      Effect.gen(function* () {
        const s = yield* Story.make(FeedChannelNoDeps, { channelId: '3', config: { view: 1 } })
        assert.deepStrictEqual(s.model.maybeConfig, Option.none())
        assert.deepStrictEqual(s.model.lifecycle, Lifecycle.Opening())
        assert.deepStrictEqual(s.subscriptions, ['live:"3"'])
        s.subscription(
          'live:"3"',
          FeedChannelMessage.FailedOpenChannel({
            error: failure('The configuration of this Feed channel could not be read'),
          })
        )
        assert.deepStrictEqual(s.model.lifecycle, Lifecycle.FailedToOpen())
        assert.deepStrictEqual(s.subscriptions, [])
        assert.strictEqual(summarize(s.model).subtitle, 'Feed · —')
        assert.deepStrictEqual(summarize(s.model).maybeStatus, status('failed', 'Danger'))
        assert.deepStrictEqual(errorMessagesOf(s.model), [
          'The configuration of this Feed channel could not be read',
        ])
      })
  )

  it.effect('a channel being opened has no protocol identity yet', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps, false)
      assert.deepStrictEqual(summarize(s.model), {
        subtitle: 'Feed · subscriptions',
        maybeStatus: status('opening', 'Warning'),
        maybeChannelId: Option.none(),
        parameters: {},
        errors: [],
      })
    })
  )

  it.effect('the header reports the opened channel', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      assert.deepStrictEqual(summarize(s.model), {
        subtitle: 'Feed · subscriptions',
        maybeStatus: status('opened', 'Success'),
        maybeChannelId: Option.some(7),
        parameters: { contract: 'AUTO' },
        errors: [],
      })
      assert.deepStrictEqual(s.subscriptions, ['live:"1"'])
    })
  )

  it.effect('an opened channel follows the server through a reconnect', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      s.send(FeedChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.REQUESTED }))
      assert.deepStrictEqual(summarize(s.model).maybeStatus, status('opening', 'Warning'))
      assert.deepStrictEqual(summarize(s.model).maybeChannelId, Option.some(7))
      s.send(FeedChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.OPENED }))
      assert.deepStrictEqual(summarize(s.model).maybeStatus, status('opened', 'Success'))
    })
  )

  it.effect(
    'a failed open is recorded on the channel, which then accepts no input and stops its live side',
    () =>
      Effect.gen(function* () {
        const s = yield* channelStory(subscriptionsProps, false)
        const before = s.model.view
        s.send(FeedChannelMessage.FailedOpenChannel({ error: failure('no client') }))
        assert.deepStrictEqual(s.model.lifecycle, Lifecycle.FailedToOpen())
        assert.deepStrictEqual(summarize(s.model).maybeStatus, status('failed', 'Danger'))
        assert.deepStrictEqual(errorMessagesOf(s.model), ['no client'])
        assert.deepStrictEqual(s.subscriptions, [])
        s.send(FeedChannelMessage.UpdatedSubscriptionSymbol({ value: 'AAPL' }))
          .send(FeedChannelMessage.SubmittedSubscription())
          .expectNone()
          .send(FeedChannelMessage.ClickedApplyConfiguration())
          .expectNone()
        assert.deepStrictEqual(s.model.view, before)
      })
  )

  it.effect('a channel that is still opening accepts no input', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(chartProps, false)
      const before = s.model
      s.send(FeedChannelMessage.UpdatedCandleSymbol({ value: 'MSFT{=d}' }))
        .send(FeedChannelMessage.SubmittedCandleSubscription())
        .expectNone()
      assert.deepStrictEqual(s.model, before)
    })
  )

  it.effect(
    'a channel the server closed keeps its identity, accepts no input and stops its live side',
    () =>
      Effect.gen(function* () {
        const s = yield* channelStory(subscriptionsProps)
        s.send(FeedChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.CLOSED }))
        assert.deepStrictEqual(summarize(s.model).maybeStatus, status('closed', 'Neutral'))
        assert.deepStrictEqual(summarize(s.model).maybeChannelId, Option.some(7))
        assert.deepStrictEqual(s.subscriptions, [])
        s.send(FeedChannelMessage.UpdatedSubscriptionSymbol({ value: 'AAPL' }))
          .send(FeedChannelMessage.SubmittedSubscription())
          .expectNone()
      })
  )

  it.effect('closing the card leaves a closed record that keeps the protocol identity', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      s.send(FeedChannelMessage.ClickedCloseCard())
      assert.deepStrictEqual(s.model.card, ChannelCard.Closed())
      assert.deepStrictEqual(
        s.model.lifecycle,
        Lifecycle.Closed({
          maybeChannel: Option.some({ protocolChannelId: 7, parameters: { contract: 'AUTO' } }),
        })
      )
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )

  it.effect('a card closed before its channel opened has no identity', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps, false)
      s.send(FeedChannelMessage.ClickedCloseCard())
      assert.deepStrictEqual(s.model.lifecycle, Lifecycle.Closed({ maybeChannel: Option.none() }))
    })
  )

  it.effect('a live side that fails outright closes the card and records why', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      const error = { type: 'CHANNEL_FAILED', message: 'Channel 1: boom', time: '12:00:00' }
      s.send(FeedChannelMessage.FailedConnector({ error }))
      assert.deepStrictEqual(s.model.card, ChannelCard.Closed())
      assert.strictEqual(s.model.lifecycle._tag, 'Closed')
      assert.deepStrictEqual(errorMessagesOf(s.model), ['Channel 1: boom'])
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )

  it.effect('a late state event does not reopen a closed channel', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      const closed = close(s.model)
      s.given(closed)
        .send(FeedChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.OPENED }))
        .send(
          FeedChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.REQUESTED })
        )
      assert.deepStrictEqual(s.model, closed)
    })
  )

  it.effect('a late open result does not reopen a closed or failed channel', () =>
    Effect.gen(function* () {
      const closedStory = yield* channelStory(subscriptionsProps, false)
      const closed = close(closedStory.model)
      closedStory.given(closed).send(succeededOpen)
      assert.deepStrictEqual(closedStory.model, closed)

      const failed = yield* channelStory(subscriptionsProps, false)
      failed
        .send(FeedChannelMessage.FailedOpenChannel({ error: failure('no client') }))
        .send(succeededOpen)
        .send(FeedChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.OPENED }))
      assert.deepStrictEqual(failed.model.lifecycle, Lifecycle.FailedToOpen())
    })
  )

  it.effect('each card owns its error list, and clearing the errors closes it', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      s.send(FeedChannelMessage.FailedAddSubscription({ error: failure('add threw') })).send(
        FeedChannelMessage.RequestedOpenCardErrors()
      )
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: true })
      )
      s.send(FeedChannelMessage.ClickedClearCardErrors())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(errorMessagesOf(s.model), [])
    })
  )
})

describe('subscriptions', () => {
  it.effect('a subscription is listed once the feed accepted it', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      submitOrder(s, 'NTV').expectExact(
        AddSubscription.make({ channelId: '1', subscription: order('NTV') })
      )
      assert.deepStrictEqual(subscriptionsOf(s.model), [])
      s.resolve(
        AddSubscription,
        FeedChannelMessage.SucceededAddSubscription({ subscription: order('NTV') })
      )
      assert.deepStrictEqual(subscriptionsOf(s.model), [order('NTV')])
    })
  )

  it.effect(
    'a subscription that could not be sent is not listed, and the failure is recorded',
    () =>
      Effect.gen(function* () {
        const s = yield* channelStory(subscriptionsProps)
        submitOrder(s, 'NTV').resolve(
          AddSubscription,
          FeedChannelMessage.FailedAddSubscription({
            error: failure('The channel has no live feed behind it'),
          })
        )
        assert.deepStrictEqual(subscriptionsOf(s.model), [])
        assert.deepStrictEqual(errorMessagesOf(s.model), ['The channel has no live feed behind it'])
      })
  )

  it.effect('keeps two sources of one symbol as separate subscriptions', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      addOrder(addOrder(s, 'NTV'), 'DEX')
      assert.deepStrictEqual(subscriptionsOf(s.model), [
        { _tag: 'Indexed', type: 'Order', symbol: 'AAPL', source: 'NTV' },
        { _tag: 'Indexed', type: 'Order', symbol: 'AAPL', source: 'DEX' },
      ])
    })
  )

  it.effect('does not add the same subscription twice', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      addOrder(s, 'NTV')
        .send(FeedChannelMessage.SubmittedSubscription())
        .expectNone()
        .send(FeedChannelMessage.SucceededAddSubscription({ subscription: order('NTV') }))
      assert.lengthOf(subscriptionsOf(s.model), 1)
    })
  )

  it.effect('an indexed subscription needs its source', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      s.send(FeedChannelMessage.PickedSubscriptionKind({ kind: 'Indexed' }))
        .send(FeedChannelMessage.UpdatedSubscriptionSymbol({ value: 'AAPL' }))
        .send(FeedChannelMessage.SubmittedSubscription())
        .expectNone()
    })
  )

  it.effect('a regular subscription carries neither a typed source nor a from time', () =>
    Effect.gen(function* () {
      const quote = Feed.FeedSubscription.Regular({ type: 'Quote', symbol: 'AAPL' })
      const s = yield* channelStory(subscriptionsProps)
      s.send(FeedChannelMessage.UpdatedSubscriptionSource({ value: 'NTV' }))
        .send(FeedChannelMessage.UpdatedSubscriptionFromTime({ value: '5' }))
        .send(FeedChannelMessage.UpdatedSubscriptionSymbol({ value: 'AAPL' }))
        .send(FeedChannelMessage.SubmittedSubscription())
        .expectExact(AddSubscription.make({ channelId: '1', subscription: quote }))
        .resolve(
          AddSubscription,
          FeedChannelMessage.SucceededAddSubscription({ subscription: quote })
        )
    })
  )

  it.effect('accepts an event type that is not on the list, and keeps from time numeric', () =>
    Effect.gen(function* () {
      const dailyCandle = Feed.FeedSubscription.TimeSeries({
        type: 'DailyCandle',
        symbol: 'AAPL{=d}',
        fromTime: 123,
      })
      const s = yield* channelStory(subscriptionsProps)
      s.send(FeedChannelMessage.PickedSubscriptionKind({ kind: 'TimeSeries' }))
        .send(FeedChannelMessage.UpdatedSubscriptionType({ value: 'DailyCandle' }))
        .send(FeedChannelMessage.UpdatedSubscriptionSymbol({ value: 'AAPL{=d}' }))
        .send(FeedChannelMessage.UpdatedSubscriptionFromTime({ value: '12ab3' }))
        .send(FeedChannelMessage.SubmittedSubscription())
        .expectExact(AddSubscription.make({ channelId: '1', subscription: dailyCandle }))
        .resolve(
          AddSubscription,
          FeedChannelMessage.SucceededAddSubscription({ subscription: dailyCandle })
        )
      assert.deepStrictEqual(subscriptionsOf(s.model), [dailyCandle])
    })
  )

  it.effect('removing sends the subscription that was added and unlists it once removed', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      addOrder(s, 'NTV')
        .send(FeedChannelMessage.ClickedRemoveSubscription({ key: 'Order#NTV:AAPL' }))
        .expectExact(RemoveSubscription.make({ channelId: '1', subscription: order('NTV') }))
      assert.deepStrictEqual(subscriptionsOf(s.model), [order('NTV')])
      s.resolve(
        RemoveSubscription,
        FeedChannelMessage.SucceededRemoveSubscription({ key: 'Order#NTV:AAPL' })
      )
      assert.deepStrictEqual(subscriptionsOf(s.model), [])
    })
  )

  it.effect('a subscription that could not be removed stays listed', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      addOrder(s, 'NTV')
        .send(FeedChannelMessage.ClickedRemoveSubscription({ key: 'Order#NTV:AAPL' }))
        .resolve(
          RemoveSubscription,
          FeedChannelMessage.FailedRemoveSubscription({ error: failure('remove threw') })
        )
      assert.deepStrictEqual(subscriptionsOf(s.model), [order('NTV')])
      assert.deepStrictEqual(errorMessagesOf(s.model), ['remove threw'])
    })
  )

  it.effect('clearing empties the list once the feed dropped its subscriptions', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      addOrder(addOrder(s, 'NTV'), 'DEX')
        .send(FeedChannelMessage.ClickedClearSubscriptions())
        .expectExact(ClearSubscriptions.make({ channelId: '1' }))
        .resolve(ClearSubscriptions, FeedChannelMessage.SucceededClearSubscriptions())
      assert.deepStrictEqual(subscriptionsOf(s.model), [])
    })
  )

  it.effect('a failed clear keeps the list and records the failure', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      addOrder(s, 'NTV')
        .send(FeedChannelMessage.ClickedClearSubscriptions())
        .resolve(
          ClearSubscriptions,
          FeedChannelMessage.FailedClearSubscriptions({ error: failure('clear threw') })
        )
      assert.deepStrictEqual(subscriptionsOf(s.model), [order('NTV')])
      assert.deepStrictEqual(errorMessagesOf(s.model), ['clear threw'])
    })
  )

  it.effect('the configuration section starts collapsed and follows its toggle', () =>
    Effect.gen(function* () {
      const isOpenOf = (next: FeedChannelModel) =>
        next.view._tag === 'Subscriptions' && next.view.state.isConfigurationOpen
      const s = yield* channelStory(subscriptionsProps)
      assert.isFalse(isOpenOf(s.model))
      s.send(FeedChannelMessage.ToggledConfiguration({ open: true }))
      assert.isTrue(isOpenOf(s.model))
    })
  )

  it.effect('applying sends the requested configuration as typed', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      s.send(FeedChannelMessage.UpdatedAggregationPeriod({ value: '5' }))
        .send(FeedChannelMessage.PickedDataFormatSelectChoice({ dataFormat: 'COMPACT' }))
        .send(FeedChannelMessage.ClickedApplyConfiguration())
        .expectExact(
          ConfigureFeed.make({
            channelId: '1',
            aggregationPeriod: '5',
            dataFormat: 'COMPACT',
            rows: [{ id: 1, type: 'Quote', fields: 'bidPrice, askPrice, bidSize, askSize' }],
          })
        )
        .resolve(ConfigureFeed, FeedChannelMessage.SucceededConfigureFeed())
    })
  )

  it.effect('configuration rows are added with an empty event type and removed by their id', () =>
    Effect.gen(function* () {
      const rowsOf = (next: FeedChannelModel) =>
        next.view._tag === 'Subscriptions'
          ? next.view.state.configuration.rows.map((row) => [row.id, row.type])
          : []
      const s = yield* channelStory(subscriptionsProps)
      s.send(FeedChannelMessage.ClickedAddFieldRow())
        .send(FeedChannelMessage.UpdatedFieldRowType({ rowId: 2, value: 'Candle' }))
        .send(FeedChannelMessage.ClickedRemoveFieldRow({ rowId: 1 }))
      assert.deepStrictEqual(rowsOf(s.model), [[2, 'Candle']])
      s.send(FeedChannelMessage.ClickedAddFieldRow())
      assert.deepStrictEqual(rowsOf(s.model), [
        [2, 'Candle'],
        [3, ''],
      ])
    })
  )

  it.effect('a configuration that could not be sent is recorded on the channel', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      s.send(FeedChannelMessage.ClickedApplyConfiguration()).resolve(
        ConfigureFeed,
        FeedChannelMessage.FailedConfigureFeed({
          error: failure('Aggregation period "x" is not a number'),
        })
      )
      assert.deepStrictEqual(errorMessagesOf(s.model), ['Aggregation period "x" is not a number'])
    })
  )
})

describe('events', () => {
  const quote = (bidPrice: number) => ({
    eventType: 'Quote',
    eventSymbol: 'AAPL',
    bidPrice,
  })

  const stateOf = (next: FeedChannelModel) =>
    next.view._tag === 'Subscriptions' ? Option.some(next.view.state) : Option.none()

  const displayedOf = (next: FeedChannelModel) => Option.map(stateOf(next), displayedEvents)

  const received = (events: ReadonlyArray<Feed.FeedEvent>) =>
    FeedChannelMessage.ReceivedEvents({ events })

  it.effect('pausing freezes what is shown while events keep arriving', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      s.send(received([quote(1)]))
        .send(FeedChannelMessage.ClickedTogglePause())
        .send(received([quote(2)]))
      assert.deepStrictEqual(displayedOf(s.model), Option.some({ Quote: { AAPL: quote(1) } }))
      s.send(FeedChannelMessage.ClickedTogglePause())
      assert.deepStrictEqual(displayedOf(s.model), Option.some({ Quote: { AAPL: quote(2) } }))
    })
  )

  it.effect(
    'clearing a paused table empties what is shown, and resuming does not bring it back',
    () =>
      Effect.gen(function* () {
        const s = yield* channelStory(subscriptionsProps)
        s.send(received([quote(1)]))
          .send(FeedChannelMessage.ClickedTogglePause())
          .send(received([quote(2)]))
          .send(FeedChannelMessage.ClickedClearEvents())
        assert.deepStrictEqual(displayedOf(s.model), Option.some({}))
        assert.deepStrictEqual(
          Option.map(stateOf(s.model), (state) => state.table._tag),
          Option.some('Paused')
        )
        s.send(received([quote(3)]))
        assert.deepStrictEqual(displayedOf(s.model), Option.some({}))
        s.send(FeedChannelMessage.ClickedTogglePause())
        assert.deepStrictEqual(displayedOf(s.model), Option.some({ Quote: { AAPL: quote(3) } }))
      })
  )

  it.effect(
    'the first type received is shown until another is selected, and clear empties the table',
    () =>
      Effect.gen(function* () {
        const s = yield* channelStory(subscriptionsProps)
        s.send(received([quote(1), { eventType: 'Trade', eventSymbol: 'AAPL' }]))
        assert.deepStrictEqual(
          Option.flatMap(stateOf(s.model), activeEventType),
          Option.some('Quote')
        )
        s.send(FeedChannelMessage.SelectedEventTypeTab({ type: 'Trade' }))
        assert.deepStrictEqual(
          Option.flatMap(stateOf(s.model), activeEventType),
          Option.some('Trade')
        )
        s.send(FeedChannelMessage.ClickedClearEvents())
        assert.deepStrictEqual(Option.flatMap(stateOf(s.model), activeEventType), Option.none())
      })
  )

  it.effect('copying sends the shown rows, and a refused clipboard is recorded', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(subscriptionsProps)
      s.send(received([quote(1)]))
        .send(FeedChannelMessage.ClickedCopyEvents())
        .expectExact(CopyEvents.make({ text: JSON.stringify([quote(1)], null, 2) }))
        .resolve(
          CopyEvents,
          FeedChannelMessage.FailedCopyEvents({
            error: failure('Could not copy the events: denied'),
          })
        )
      assert.deepStrictEqual(errorMessagesOf(s.model), ['Could not copy the events: denied'])
    })
  )
})

describe('candle chart', () => {
  const chartOf = (next: FeedChannelModel) =>
    next.view._tag === 'Chart' ? Option.some(next.view.state) : Option.none()

  const activeOf = (next: FeedChannelModel) =>
    Option.flatMap(chartOf(next), (state) => state.maybeActive)

  const candleCountOf = (next: FeedChannelModel) =>
    Option.map(activeOf(next), (active) => active.candles.length)

  const chartErrorOf = (next: FeedChannelModel) =>
    Option.flatMap(chartOf(next), (state) => state.maybeChartError)

  const subscribe = (s: ChannelStory, generation: number) =>
    s
      .send(FeedChannelMessage.SubmittedCandleSubscription())
      .resolve(
        SetCandleSubscription,
        FeedChannelMessage.SucceededSetCandleSubscription({ generation })
      )

  it.effect('a complete series replaces an earlier series when a candle disappears', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(chartProps)
      subscribe(s, 1)
        .send(FeedChannelMessage.ReceivedCandles({ generation: 1, candles: candleSeries(2) }))
        .send(FeedChannelMessage.ReceivedCandles({ generation: 1, candles: candleSeries(1) }))
      assert.deepStrictEqual(
        Option.map(activeOf(s.model), (active) => active.candles),
        Option.some(candleSeries(1))
      )
    })
  )

  it.effect('subscribing starts a new generation and clears an earlier chart error', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(chartProps)
      s.send(FeedChannelMessage.FailedDrawCandles({ generation: 0, reason: 'boom' }))
        .send(FeedChannelMessage.UpdatedCandleFromTime({ value: '10x' }))
        .send(FeedChannelMessage.SubmittedCandleSubscription())
        .expectExact(
          SetCandleSubscription.make({
            channelId: '2',
            generation: 1,
            subscription: { symbol: 'AAPL{=d}', fromTime: 10 },
          })
        )
        .resolve(
          SetCandleSubscription,
          FeedChannelMessage.SucceededSetCandleSubscription({ generation: 1 })
        )
      assert.deepStrictEqual(s.model.view, {
        _tag: 'Chart',
        state: {
          symbol: 'AAPL{=d}',
          fromTime: '10',
          lastGeneration: 1,
          maybeActive: Option.some({
            generation: 1,
            subscription: { symbol: 'AAPL{=d}', fromTime: 10 },
            candles: [],
          }),
          maybeChartError: Option.none(),
        },
      })
    })
  )

  it.effect('a candle count of the previous subscription does not reach the next one', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(chartProps)
      subscribe(s, 1).send(
        FeedChannelMessage.ReceivedCandles({ generation: 1, candles: candleSeries(5) })
      )
      assert.deepStrictEqual(candleCountOf(s.model), Option.some(5))
      subscribe(s, 2).send(
        FeedChannelMessage.ReceivedCandles({ generation: 1, candles: candleSeries(9) })
      )
      assert.deepStrictEqual(candleCountOf(s.model), Option.some(0))
      s.send(FeedChannelMessage.ReceivedCandles({ generation: 2, candles: candleSeries(3) }))
      assert.deepStrictEqual(candleCountOf(s.model), Option.some(3))
    })
  )

  it.effect('a drawing failure of the previous subscription does not reach the next one', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(chartProps)
      subscribe(subscribe(s, 1), 2).send(
        FeedChannelMessage.FailedDrawCandles({ generation: 1, reason: 'stale' })
      )
      assert.deepStrictEqual(chartErrorOf(s.model), Option.none())
      s.send(FeedChannelMessage.FailedDrawCandles({ generation: 2, reason: 'bad candle' }))
      assert.deepStrictEqual(chartErrorOf(s.model), Option.some('bad candle'))
    })
  )

  it.effect('a subscription that could not be set is not shown as active', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(chartProps)
      s.send(FeedChannelMessage.SubmittedCandleSubscription()).resolve(
        SetCandleSubscription,
        FeedChannelMessage.FailedSetCandleSubscription({
          generation: 1,
          error: failure('set threw'),
        })
      )
      assert.deepStrictEqual(activeOf(s.model), Option.none())
      assert.deepStrictEqual(errorMessagesOf(s.model), ['set threw'])
    })
  )

  it.effect('a failure of the previous subscription leaves the current one active', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(chartProps)
      subscribe(subscribe(s, 1), 2).send(
        FeedChannelMessage.FailedSetCandleSubscription({ generation: 1, error: failure('late') })
      )
      assert.deepStrictEqual(
        Option.map(activeOf(s.model), (active) => active.generation),
        Option.some(2)
      )
      assert.deepStrictEqual(errorMessagesOf(s.model), ['late'])
    })
  )

  it.effect('an empty symbol is not subscribed', () =>
    Effect.gen(function* () {
      const s = yield* channelStory(chartProps)
      s.send(FeedChannelMessage.UpdatedCandleSymbol({ value: '  ' }))
        .send(FeedChannelMessage.SubmittedCandleSubscription())
        .expectNone()
    })
  )
})
