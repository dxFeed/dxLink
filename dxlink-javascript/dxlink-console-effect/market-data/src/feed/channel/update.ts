import { UiStruct } from '@effect/ui'
import { Array, Match, Option, Record, pipe } from 'effect'

import { DXLinkChannelState } from '@dxfeed/dxlink-api'
import {
  type ChannelProps,
  type ReportedError,
  clearErrors,
  closeChannelCard,
  emptyErrorLog,
  openChannelCard,
  prependError,
  toggleChannelCard,
  withChannelErrorList,
} from '@dxfeed/dxlink-console-effect-core'

import { Feed } from '../domain'
import { FeedConfigCodec } from '../request/model'
import {
  AddSubscription,
  ClearSubscriptions,
  ConfigureFeed,
  CopyEvents,
  RemoveSubscription,
  SetCandleSubscription,
} from './command'
import { FeedChannelDef } from './definition'
import { FeedChannelMessage } from './message'
import {
  type ChannelLink,
  type ChartState,
  type ConfigurationForm,
  type ConfigurationRow,
  EventsTable,
  type FeedChannelModel,
  Lifecycle,
  type OpenedChannel,
  type SubscriptionForm,
  type SubscriptionsState,
  View,
} from './model'

const DIGITS_ONLY = /[^0-9]/g

const toNumber = (draft: string): number => {
  const parsed = Number(draft)

  return Number.isFinite(parsed) ? parsed : 0
}

/** A row of the accept-event-fields editor whose event type reads `type`. */
const configurationRow = (id: number, type: string, fields: string): ConfigurationRow => ({
  id,
  type,
  isTypeOpen: false,
  fields,
})

const initialSubscriptionsState = (): SubscriptionsState => ({
  form: {
    kind: 'Regular',
    type: 'Quote',
    isTypeOpen: false,
    symbol: '',
    source: '',
    isSourceOpen: false,
    fromTime: '0',
  },
  configuration: {
    aggregationPeriod: '',
    dataFormat: '',
    isDataFormatOpen: false,
    rows: [configurationRow(1, 'Quote', 'bidPrice, askPrice, bidSize, askSize')],
    nextRowId: 2,
  },
  subscriptions: [],
  isConfigurationOpen: false,
  applied: {
    maybeAggregationPeriod: Option.none(),
    dataFormat: 'FULL',
    eventFields: {},
  },
  table: EventsTable.Live({ events: {} }),
  maybeActiveType: Option.none(),
})

const initialChartState = (): ChartState => ({
  symbol: 'AAPL{=d}',
  fromTime: '0',
  lastGeneration: 0,
  maybeActive: Option.none(),
  maybeChartError: Option.none(),
})

/**
 * A channel starts out being opened, in an open card; its live side then opens it. A config
 * that cannot be read reaches the live side as `None`, which reports it as a failed open; the
 * card shows the subscriptions view, the one a request opens unless it asks for the chart.
 */
export const initFeedChannel = (props: ChannelProps): FeedChannelModel => {
  const maybeConfig = FeedConfigCodec.decode(props.config)

  return {
    maybeConfig,
    lifecycle: Lifecycle.Opening(),
    card: openChannelCard(),
    errorLog: emptyErrorLog(),
    view: Option.exists(maybeConfig, (config) => config.view === 'Chart')
      ? View.Chart({ state: initialChartState() })
      : View.Subscriptions({ state: initialSubscriptionsState() }),
  }
}

// LIFECYCLE

/** Whether the channel's live side should be running: it is being opened, or is open. */
export const needsConnection = (lifecycle: Lifecycle): boolean =>
  lifecycle._tag === 'Opening' || lifecycle._tag === 'Opened'

/** The link a protocol channel state stands for; `None` for a channel that is closed. */
const linkOf = (channelState: DXLinkChannelState): Option.Option<ChannelLink> =>
  Match.value(channelState).pipe(
    Match.withReturnType<Option.Option<ChannelLink>>(),
    Match.when(DXLinkChannelState.OPENED, () => Option.some('Ready')),
    Match.when(DXLinkChannelState.REQUESTED, () => Option.some('Requested')),
    Match.orElse(() => Option.none())
  )

/** The lifecycle of an opened channel that reports `channelState`. */
const lifecycleOf = (channel: OpenedChannel, channelState: DXLinkChannelState): Lifecycle =>
  Option.match(linkOf(channelState), {
    onNone: () => Lifecycle.Closed({ maybeChannel: Option.some(channel) }),
    onSome: (link) => Lifecycle.Opened({ channel, link }),
  })

/**
 * Handle input to the live channel. A channel accepts it only while it is opened: before
 * that, and after it failed or closed, there is no feed behind it to act on.
 */
const whenOpened = <A>(model: FeedChannelModel, onOpened: () => A): A | FeedChannelModel =>
  model.lifecycle._tag === 'Opened' ? onOpened() : model

const withError = (model: FeedChannelModel, error: ReportedError): FeedChannelModel =>
  UiStruct.evolve(model, { errorLog: (errorLog) => prependError(errorLog, error) })

/**
 * The channel as it reads once it is closed: a record that keeps the protocol identity it had
 * if it was ever opened.
 */
export const close = (model: FeedChannelModel): FeedChannelModel =>
  UiStruct.evolve(model, {
    lifecycle: (lifecycle) =>
      Lifecycle.match(lifecycle, {
        Opening: () => Lifecycle.Closed({ maybeChannel: Option.none() }),
        Opened: ({ channel }) => Lifecycle.Closed({ maybeChannel: Option.some(channel) }),
        FailedToOpen: () => Lifecycle.Closed({ maybeChannel: Option.none() }),
        Closed: () => lifecycle,
      }),
  })

/** The card closed for good: its channel is closed, and its live side stops. */
const closeCard = (model: FeedChannelModel): FeedChannelModel =>
  UiStruct.evolve(close(model), { card: closeChannelCard })

// VIEW STATE

/** Apply a change to the subscriptions view; a chart channel is left as it is. */
const mapSubscriptions = (
  model: FeedChannelModel,
  f: (state: SubscriptionsState) => SubscriptionsState
): FeedChannelModel =>
  UiStruct.evolve(model, {
    view: (view) =>
      View.match(view, {
        Subscriptions: ({ state }) => View.Subscriptions({ state: f(state) }),
        Chart: () => view,
      }),
  })

/** Apply a change to the chart view; a subscriptions channel is left as it is. */
const mapChart = (
  model: FeedChannelModel,
  f: (state: ChartState) => ChartState
): FeedChannelModel =>
  UiStruct.evolve(model, {
    view: (view) =>
      View.match(view, {
        Subscriptions: () => view,
        Chart: ({ state }) => View.Chart({ state: f(state) }),
      }),
  })

const maybeSubscriptions = (model: FeedChannelModel): Option.Option<SubscriptionsState> =>
  model.view._tag === 'Subscriptions' ? Option.some(model.view.state) : Option.none()

const maybeChart = (model: FeedChannelModel): Option.Option<ChartState> =>
  model.view._tag === 'Chart' ? Option.some(model.view.state) : Option.none()

const mapForm = (
  model: FeedChannelModel,
  f: (form: SubscriptionForm) => SubscriptionForm
): FeedChannelModel => mapSubscriptions(model, (state) => UiStruct.evolve(state, { form: f }))

const mapConfiguration = (
  model: FeedChannelModel,
  f: (configuration: ConfigurationForm) => ConfigurationForm
): FeedChannelModel =>
  mapSubscriptions(model, (state) => UiStruct.evolve(state, { configuration: f }))

const mapRow = (
  model: FeedChannelModel,
  rowId: number,
  f: (row: ConfigurationRow) => ConfigurationRow
): FeedChannelModel =>
  mapConfiguration(model, (configuration) =>
    UiStruct.evolve(configuration, {
      rows: Array.map((row) => (row.id === rowId ? f(row) : row)),
    })
  )

const mapTable = (
  model: FeedChannelModel,
  f: (table: EventsTable) => EventsTable
): FeedChannelModel => mapSubscriptions(model, (state) => UiStruct.evolve(state, { table: f }))

const isListed = (state: SubscriptionsState, key: string): boolean =>
  Array.some(state.subscriptions, (existing) => Feed.subscriptionKey(existing) === key)

/** Apply a change to the candle subscription `generation` names; any other is left as it is. */
const mapActiveCandles = (
  model: FeedChannelModel,
  generation: number,
  f: (state: ChartState) => ChartState
): FeedChannelModel =>
  mapChart(model, (state) =>
    Option.exists(state.maybeActive, (active) => active.generation === generation)
      ? f(state)
      : state
  )

/**
 * The subscription the form describes, or `None` while it cannot be added: type and symbol
 * are required, and an indexed subscription needs its source.
 */
export const formToSubscription = (
  form: SubscriptionForm
): Option.Option<Feed.FeedSubscription> => {
  const type = form.type.trim()
  const symbol = form.symbol.trim()
  const source = form.source.trim()
  if (type === '' || symbol === '') {
    return Option.none()
  }

  return Match.value(form.kind).pipe(
    Match.withReturnType<Option.Option<Feed.FeedSubscription>>(),
    Match.when('Regular', () => Option.some(Feed.FeedSubscription.Regular({ type, symbol }))),
    Match.when('Indexed', () =>
      source === ''
        ? Option.none()
        : Option.some(Feed.FeedSubscription.Indexed({ type, symbol, source }))
    ),
    Match.when('TimeSeries', () =>
      Option.some(
        Feed.FeedSubscription.TimeSeries({ type, symbol, fromTime: toNumber(form.fromTime) })
      )
    ),
    Match.exhaustive
  )
}

/** The events the table shows: the frozen rows while paused, the live ones otherwise. */
export const displayedEvents = (state: SubscriptionsState): Feed.EventsByType =>
  EventsTable.match(state.table, {
    Live: ({ events }) => events,
    Paused: ({ frozen }) => frozen,
  })

/** The selected event type if it still has a tab, otherwise the first type received. */
export const activeEventType = (state: SubscriptionsState): Option.Option<string> => {
  const types = Record.keys(displayedEvents(state))

  return pipe(
    state.maybeActiveType,
    Option.filter((type) => Array.contains(types, type)),
    Option.orElse(() => Array.head(types))
  )
}

/** The rows of one event type, in arrival order of their keys. */
export const rowsOf = (
  events: Feed.EventsByType,
  type: string
): ReadonlyArray<Readonly<{ key: string; event: Feed.FeedEvent }>> =>
  pipe(
    Record.get(events, type),
    Option.match({
      onNone: () => [],
      onSome: (byKey) => Array.map(Record.toEntries(byKey), ([key, event]) => ({ key, event })),
    })
  )

// UPDATE

export const update = FeedChannelDef.update(($, message) => {
  const model = $.model
  const channelId = $.props.channelId

  return FeedChannelMessage.match(message, {
    SucceededOpenChannel: ({ channelState, protocolChannelId, parameters }) =>
      UiStruct.evolve(model, {
        lifecycle: (lifecycle) =>
          Lifecycle.match(lifecycle, {
            Opening: () => lifecycleOf({ protocolChannelId, parameters }, channelState),
            Opened: () => lifecycle,
            FailedToOpen: () => lifecycle,
            Closed: () => lifecycle,
          }),
      }),

    FailedOpenChannel: ({ error }) =>
      UiStruct.evolve(withError(model, error), {
        lifecycle: (lifecycle) =>
          Lifecycle.match(lifecycle, {
            Opening: () => Lifecycle.FailedToOpen(),
            Opened: () => lifecycle,
            FailedToOpen: () => lifecycle,
            Closed: () => lifecycle,
          }),
      }),

    // NOTE: only an opened channel follows its protocol state. State changes are gathered
    // into batches, so one can arrive after the channel was closed here, and it must not
    // reopen it. While opening there is nothing to move yet: the open result carries the
    // state the channel had when it was sampled.
    ChangedChannelState: ({ channelState }) =>
      UiStruct.evolve(model, {
        lifecycle: (lifecycle) =>
          Lifecycle.match(lifecycle, {
            Opening: () => lifecycle,
            Opened: ({ channel }) => lifecycleOf(channel, channelState),
            FailedToOpen: () => lifecycle,
            Closed: () => lifecycle,
          }),
      }),

    ReportedChannelError: ({ error }) => withError(model, error),

    FailedConnector: ({ error }) => closeCard(withError(model, error)),

    ClickedToggleCard: () => UiStruct.evolve(model, { card: toggleChannelCard }),

    ClickedCloseCard: () => closeCard(model),

    ClickedClearCardErrors: () =>
      UiStruct.evolve(model, { card: withChannelErrorList(false), errorLog: clearErrors }),

    RequestedOpenCardErrors: () => UiStruct.evolve(model, { card: withChannelErrorList(true) }),

    RequestedCloseCardErrors: () => UiStruct.evolve(model, { card: withChannelErrorList(false) }),

    PickedSubscriptionKind: ({ kind }) =>
      whenOpened(model, () => mapForm(model, (form) => UiStruct.evolve(form, { kind }))),

    UpdatedSubscriptionType: ({ value }) =>
      whenOpened(model, () => mapForm(model, (form) => UiStruct.evolve(form, { type: value }))),

    RequestedOpenSubscriptionTypeCombobox: () =>
      whenOpened(model, () =>
        mapForm(model, (form) => UiStruct.evolve(form, { isTypeOpen: true }))
      ),

    RequestedCloseSubscriptionTypeCombobox: () =>
      mapForm(model, (form) => UiStruct.evolve(form, { isTypeOpen: false })),

    UpdatedSubscriptionSymbol: ({ value }) =>
      whenOpened(model, () => mapForm(model, (form) => UiStruct.evolve(form, { symbol: value }))),

    UpdatedSubscriptionSource: ({ value }) =>
      whenOpened(model, () => mapForm(model, (form) => UiStruct.evolve(form, { source: value }))),

    RequestedOpenSubscriptionSourceCombobox: () =>
      whenOpened(model, () =>
        mapForm(model, (form) => UiStruct.evolve(form, { isSourceOpen: true }))
      ),

    RequestedCloseSubscriptionSourceCombobox: () =>
      mapForm(model, (form) => UiStruct.evolve(form, { isSourceOpen: false })),

    UpdatedSubscriptionFromTime: ({ value }) =>
      whenOpened(model, () =>
        mapForm(model, (form) =>
          UiStruct.evolve(form, { fromTime: value.replace(DIGITS_ONLY, '') })
        )
      ),

    // NOTE: a subscription joins the list when the feed has accepted it, not when it is
    // submitted, so the list never names one that was not sent.
    SubmittedSubscription: () =>
      whenOpened(model, () =>
        pipe(
          maybeSubscriptions(model),
          Option.flatMap((state) =>
            pipe(
              formToSubscription(state.form),
              Option.filter((subscription) => !isListed(state, Feed.subscriptionKey(subscription)))
            )
          ),
          Option.match({
            onNone: () => model,
            onSome: (subscription) => $.run(AddSubscription.make({ channelId, subscription })),
          })
        )
      ),

    SucceededAddSubscription: ({ subscription }) =>
      mapSubscriptions(model, (state) =>
        isListed(state, Feed.subscriptionKey(subscription))
          ? state
          : UiStruct.evolve(state, { subscriptions: Array.append(subscription) })
      ),

    FailedAddSubscription: ({ error }) => withError(model, error),

    ClickedRemoveSubscription: ({ key }) =>
      whenOpened(model, () =>
        pipe(
          maybeSubscriptions(model),
          Option.flatMap((state) =>
            Array.findFirst(
              state.subscriptions,
              (subscription) => Feed.subscriptionKey(subscription) === key
            )
          ),
          Option.match({
            onNone: () => model,
            onSome: (subscription) => $.run(RemoveSubscription.make({ channelId, subscription })),
          })
        )
      ),

    SucceededRemoveSubscription: ({ key }) =>
      mapSubscriptions(model, (state) =>
        UiStruct.evolve(state, {
          subscriptions: Array.filter((existing) => Feed.subscriptionKey(existing) !== key),
        })
      ),

    FailedRemoveSubscription: ({ error }) => withError(model, error),

    ClickedClearSubscriptions: () =>
      whenOpened(model, () => $.run(ClearSubscriptions.make({ channelId }))),

    SucceededClearSubscriptions: () =>
      mapSubscriptions(model, (state) => UiStruct.evolve(state, { subscriptions: [] })),

    FailedClearSubscriptions: ({ error }) => withError(model, error),

    ToggledConfiguration: ({ open }) =>
      mapSubscriptions(model, (state) => UiStruct.evolve(state, { isConfigurationOpen: open })),

    UpdatedAggregationPeriod: ({ value }) =>
      whenOpened(model, () =>
        mapConfiguration(model, (configuration) =>
          UiStruct.evolve(configuration, { aggregationPeriod: value })
        )
      ),

    RequestedOpenDataFormatSelect: () =>
      whenOpened(model, () =>
        mapConfiguration(model, (configuration) =>
          UiStruct.evolve(configuration, { isDataFormatOpen: true })
        )
      ),

    RequestedCloseDataFormatSelect: () =>
      mapConfiguration(model, (configuration) =>
        UiStruct.evolve(configuration, { isDataFormatOpen: false })
      ),

    PickedDataFormatSelectChoice: ({ dataFormat }) =>
      whenOpened(model, () =>
        mapConfiguration(model, (configuration) =>
          UiStruct.evolve(configuration, { dataFormat, isDataFormatOpen: false })
        )
      ),

    UpdatedFieldRowType: ({ rowId, value }) =>
      whenOpened(model, () => mapRow(model, rowId, (row) => UiStruct.evolve(row, { type: value }))),

    RequestedOpenFieldRowTypeCombobox: ({ rowId }) =>
      whenOpened(model, () =>
        mapRow(model, rowId, (row) => UiStruct.evolve(row, { isTypeOpen: true }))
      ),

    RequestedCloseFieldRowTypeCombobox: ({ rowId }) =>
      mapRow(model, rowId, (row) => UiStruct.evolve(row, { isTypeOpen: false })),

    UpdatedFieldRowFields: ({ rowId, value }) =>
      whenOpened(model, () =>
        mapRow(model, rowId, (row) => UiStruct.evolve(row, { fields: value }))
      ),

    ClickedRemoveFieldRow: ({ rowId }) =>
      whenOpened(model, () =>
        mapConfiguration(model, (configuration) =>
          UiStruct.evolve(configuration, { rows: Array.filter((row) => row.id !== rowId) })
        )
      ),

    ClickedAddFieldRow: () =>
      whenOpened(model, () =>
        mapConfiguration(model, (configuration) =>
          UiStruct.evolve(configuration, {
            rows: Array.append(configurationRow(configuration.nextRowId, '', '')),
            nextRowId: (nextRowId) => nextRowId + 1,
          })
        )
      ),

    ClickedApplyConfiguration: () =>
      whenOpened(model, () =>
        Option.match(maybeSubscriptions(model), {
          onNone: () => model,
          onSome: ({ configuration }) =>
            $.run(
              ConfigureFeed.make({
                channelId,
                aggregationPeriod: configuration.aggregationPeriod,
                dataFormat: configuration.dataFormat,
                rows: Array.map(configuration.rows, (row) => ({
                  id: row.id,
                  type: row.type,
                  fields: row.fields,
                })),
              })
            ),
        })
      ),

    SucceededConfigureFeed: () => model,

    FailedConfigureFeed: ({ error }) => withError(model, error),

    ChangedAppliedConfig: ({ applied }) =>
      mapSubscriptions(model, (state) => UiStruct.evolve(state, { applied })),

    ReceivedEvents: ({ events }) =>
      mapTable(model, (table) =>
        EventsTable.match(table, {
          Live: (live) => EventsTable.Live({ events: Feed.upsertEvents(live.events, events) }),
          Paused: (paused) =>
            EventsTable.Paused({
              frozen: paused.frozen,
              events: Feed.upsertEvents(paused.events, events),
            }),
        })
      ),

    SelectedEventTypeTab: ({ type }) =>
      mapSubscriptions(model, (state) =>
        UiStruct.evolve(state, { maybeActiveType: Option.some(type) })
      ),

    ClickedTogglePause: () =>
      mapTable(model, (table) =>
        EventsTable.match(table, {
          Live: ({ events }) => EventsTable.Paused({ frozen: events, events }),
          Paused: ({ events }) => EventsTable.Live({ events }),
        })
      ),

    // NOTE: clearing empties what is on screen and what was gathered underneath it alike,
    // so a paused table goes empty at once and resuming does not bring cleared rows back.
    ClickedClearEvents: () =>
      mapTable(model, (table) =>
        EventsTable.match(table, {
          Live: () => EventsTable.Live({ events: {} }),
          Paused: () => EventsTable.Paused({ frozen: {}, events: {} }),
        })
      ),

    ClickedCopyEvents: () =>
      pipe(
        maybeSubscriptions(model),
        Option.flatMap((state) =>
          Option.map(activeEventType(state), (type) =>
            Array.map(rowsOf(displayedEvents(state), type), (row) => row.event)
          )
        ),
        Option.match({
          onNone: () => model,
          onSome: (rows) => $.run(CopyEvents.make({ text: JSON.stringify(rows, null, 2) })),
        })
      ),

    SucceededCopyEvents: () => model,

    FailedCopyEvents: ({ error }) => withError(model, error),

    UpdatedCandleSymbol: ({ value }) =>
      whenOpened(model, () =>
        mapChart(model, (state) => UiStruct.evolve(state, { symbol: value }))
      ),

    UpdatedCandleFromTime: ({ value }) =>
      whenOpened(model, () =>
        mapChart(model, (state) =>
          UiStruct.evolve(state, { fromTime: value.replace(DIGITS_ONLY, '') })
        )
      ),

    SubmittedCandleSubscription: () =>
      whenOpened(model, () =>
        pipe(
          maybeChart(model),
          Option.filter((state) => state.symbol.trim() !== ''),
          Option.match({
            onNone: () => model,
            onSome: (state) => {
              const generation = state.lastGeneration + 1
              const subscription = {
                symbol: state.symbol.trim(),
                fromTime: toNumber(state.fromTime),
              }

              return $.set(
                mapChart(model, (chart) =>
                  UiStruct.evolve(chart, {
                    lastGeneration: generation,
                    maybeActive: Option.some({ generation, subscription, candles: [] }),
                    maybeChartError: Option.none(),
                  })
                )
              ).run(SetCandleSubscription.make({ channelId, generation, subscription }))
            },
          })
        )
      ),

    SucceededSetCandleSubscription: () => model,

    FailedSetCandleSubscription: ({ generation, error }) =>
      mapActiveCandles(withError(model, error), generation, (state) =>
        UiStruct.evolve(state, { maybeActive: Option.none() })
      ),

    ReceivedCandles: ({ generation, candles }) =>
      mapActiveCandles(model, generation, (state) =>
        UiStruct.evolve(state, {
          maybeActive: Option.map((active) => UiStruct.evolve(active, { candles })),
        })
      ),

    FailedDrawCandles: ({ generation, reason }) =>
      mapChart(model, (state) =>
        state.lastGeneration === generation
          ? UiStruct.evolve(state, { maybeChartError: Option.some(reason) })
          : state
      ),
  })
})
