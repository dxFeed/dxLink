import { Array, Duration, Effect, Match, MutableRef, Option, type Scope, Stream } from 'effect'

import {
  type FeedConfig as AppliedFeedConfig,
  type DXLinkChannel,
  DXLinkChannelState,
  type DXLinkClient,
  type DXLinkError,
  DXLinkFeed,
  DXLinkLogLevel,
  FeedContract,
  type FeedEventData,
} from '@dxfeed/dxlink-api'
import {
  type ChannelConnect,
  DxLinkClient,
  describeChannelParameters,
  reportError,
} from '@dxfeed/dxlink-console-effect-core'

import { ChannelFailure, attempt } from '../../lib/failure'
import { type LiveBuffer, makeLiveBuffer, mergeAll } from '../../lib/liveBuffer'
import { Candles, Feed } from '../domain'
import { FeedHandle, type LiveFeed } from '../live/service'
import { FeedChannelMessage } from './message'
import type { AppliedConfig } from './model'

/** How long incoming signals are gathered before they become Messages: about ten a second. */
const FLUSH_INTERVAL = Duration.millis(100)

type Emit = (message: FeedChannelMessage) => void

/** What the live side of a card starts from: `None` when the card's config could not be read. */
export type FeedLive = Readonly<{ maybeConfig: Option.Option<Feed.FeedConfig> }>

/**
 * What a live FEED channel reports, as its listeners see it. Signals are coalesced as they
 * arrive and gathered into batches before they become Messages, where errors are stamped.
 */
export type FeedSignal =
  | Readonly<{ _tag: 'Events'; events: ReadonlyArray<FeedEventData> }>
  | Readonly<{ _tag: 'Config'; config: AppliedFeedConfig }>
  | Readonly<{ _tag: 'State'; state: DXLinkChannelState }>
  | Readonly<{ _tag: 'Error'; type: string; message: string }>
  | Readonly<{ _tag: 'Candles'; generation: number; candles: ReadonlyArray<Candles.Candle> }>

/**
 * What waits for the next batch: the signals as they arrived, except that a run of event
 * signals waits as one map of the latest event of each row, in the order the rows first
 * arrived.
 */
export type PendingSignal =
  | Exclude<FeedSignal, Readonly<{ _tag: 'Events' }>>
  | Readonly<{ _tag: 'Events'; byRow: Map<string, FeedEventData> }>

/** The row an event updates in the table: its event type, then its row key. */
const rowOf = (event: FeedEventData): string =>
  `${Feed.eventType(event)}\u0000${Feed.eventKey(event)}`

/** Start a new run of events at the end of what waits, and return its map of rows. */
const startEventRun = (pending: Array<PendingSignal>): Map<string, FeedEventData> => {
  const byRow = new Map<string, FeedEventData>()
  pending.push({ _tag: 'Events', byRow })

  return byRow
}

/**
 * Fold one signal into what waits for the next batch.
 *
 * An event signal joins the run of events waiting last, where each event replaces the
 * waiting event of its row and keeps that row's place: the table keeps one row per event
 * type and key, the latest winning, so the events it replaces could never be seen. A burst of
 * frames therefore costs one Message — and one render — and holds one event per row, while
 * the order of events relative to a config or state change is kept. A candle series replaces
 * the one waiting last when both belong to one generation, since each is the complete series.
 * Everything else — state and config changes, errors — waits in the order it arrived.
 */
export const mergeSignal = (pending: Array<PendingSignal>, signal: FeedSignal): void => {
  const last = pending.at(-1)
  if (signal._tag === 'Events') {
    const byRow = last?._tag === 'Events' ? last.byRow : startEventRun(pending)
    for (const event of signal.events) {
      byRow.set(rowOf(event), event)
    }
  } else if (
    signal._tag === 'Candles' &&
    last?._tag === 'Candles' &&
    last.generation === signal.generation
  ) {
    pending[pending.length - 1] = signal
  } else {
    pending.push(signal)
  }
}

/** A waiting signal as it is let through: a run of events as the events it kept. */
export const releaseSignal = (pending: PendingSignal): FeedSignal =>
  pending._tag === 'Events'
    ? { _tag: 'Events', events: Array.fromIterable(pending.byRow.values()) }
    : pending

/** What one batch lets through of `signals`: {@link mergeSignal} applied to each in turn. */
export const coalesce = (signals: ReadonlyArray<FeedSignal>): ReadonlyArray<FeedSignal> =>
  Array.map(mergeAll(signals, mergeSignal), releaseSignal)

/** Where a channel's listeners leave their signals, coalesced by {@link mergeSignal}. */
export const makeFeedBuffer: Effect.Effect<LiveBuffer<FeedSignal, PendingSignal>> =
  makeLiveBuffer(mergeSignal)

export const toAppliedConfig = (config: AppliedFeedConfig): AppliedConfig => ({
  maybeAggregationPeriod: Option.liftPredicate(
    config.aggregationPeriod,
    (period) => !Number.isNaN(period)
  ),
  dataFormat: config.dataFormat,
  eventFields: config.eventFields,
})

const toMessage = (signal: FeedSignal): Effect.Effect<FeedChannelMessage> =>
  Match.value(signal).pipe(
    Match.withReturnType<Effect.Effect<FeedChannelMessage>>(),
    Match.tag('Events', ({ events }) =>
      Effect.succeed(
        FeedChannelMessage.ReceivedEvents({ events: Array.map(events, Feed.toFeedEvent) })
      )
    ),
    Match.tag('Config', ({ config }) =>
      Effect.succeed(FeedChannelMessage.ChangedAppliedConfig({ applied: toAppliedConfig(config) }))
    ),
    Match.tag('State', ({ state }) =>
      Effect.succeed(FeedChannelMessage.ChangedChannelState({ channelState: state }))
    ),
    Match.tag('Error', ({ type, message }) =>
      Effect.map(reportError({ type, message }), (error) =>
        FeedChannelMessage.ReportedChannelError({ error })
      )
    ),
    Match.tag('Candles', ({ generation, candles }) =>
      Effect.succeed(FeedChannelMessage.ReceivedCandles({ generation, candles }))
    ),
    Match.exhaustive
  )

const emitSignal = Effect.fnUntraced(function* (signal: FeedSignal, emit: Emit) {
  emit(yield* toMessage(signal))
})

/**
 * Turn the signals of one channel into its Messages for as long as it runs, up to its
 * closure. Signals are coalesced as they arrive and gathered for {@link FLUSH_INTERVAL},
 * which bounds how often a busy feed can make the console update and render, and how much
 * waits in between.
 */
export const pump = (
  signals: LiveBuffer<FeedSignal, PendingSignal>,
  emit: Emit
): Effect.Effect<void> =>
  signals.batches(FLUSH_INTERVAL).pipe(
    Stream.flattenIterable,
    Stream.takeUntil(
      (signal) => signal._tag === 'State' && signal.state === DXLinkChannelState.CLOSED
    ),
    Stream.runForEach((signal) => emitSignal(releaseSignal(signal), emit))
  )

/** Feed and space are omitted from the protocol when empty; DEBUG puts the traffic in the log. */
const feedOptions = ({ feed, space }: Feed.FeedConfig) => ({
  ...(feed === '' ? {} : { feed }),
  ...(space === '' ? {} : { space }),
  logLevel: DXLinkLogLevel.DEBUG,
})

const opened = (channel: DXLinkChannel) =>
  FeedChannelMessage.SucceededOpenChannel({
    channelState: channel.getState(),
    protocolChannelId: channel.id,
    parameters: describeChannelParameters(channel.parameters),
  })

/**
 * Build a live dxLink object and wire it up, returning what `wire` made of it.
 *
 * An object exists — and holds its protocol channel — from the moment `make` returns, so one
 * whose wiring throws is closed before the failure is reported: a failed open leaves nothing
 * behind.
 */
export const acquireWired = <Live, Wired>(
  make: () => Live,
  wire: (live: Live) => Wired,
  close: (live: Live) => void
): Effect.Effect<Wired, ChannelFailure> =>
  Effect.flatMap(attempt(make), (live) =>
    Effect.tapError(
      attempt(() => wire(live)),
      () => Effect.ignore(attempt(() => close(live)))
    )
  )

/** A channel that is open and listened to: its handle, and the Message that says it opened. */
type OpenedHandle = Readonly<{
  handle: LiveFeed
  message: Extract<FeedChannelMessage, { _tag: 'SucceededOpenChannel' }>
}>

type Offer = (signal: FeedSignal) => void

const offerError =
  (offer: Offer) =>
  (error: DXLinkError): void => {
    offer({ _tag: 'Error', type: error.type, message: error.message })
  }

/** Open an AUTO-contract feed, which accepts all three subscription shapes. */
const openFeed = (
  client: DXLinkClient,
  config: Feed.FeedConfig,
  offer: Offer
): Effect.Effect<OpenedHandle, ChannelFailure> =>
  acquireWired(
    () => new DXLinkFeed(client, FeedContract.AUTO, feedOptions(config)),
    (feed): OpenedHandle => {
      feed.addEventListener((events) => {
        offer({ _tag: 'Events', events })
      })
      feed.addConfigChangeListener((config) => {
        offer({ _tag: 'Config', config })
      })
      feed.addStateChangeListener((state) => {
        offer({ _tag: 'State', state })
      })
      feed.getChannel().addErrorListener(offerError(offer))

      return { handle: { _tag: 'Feed', feed }, message: opened(feed.getChannel()) }
    },
    (feed) => {
      feed.close()
    }
  )

/**
 * Open the candle aggregator behind the chart view, over a HISTORY feed of its own. What it
 * reports is stamped with the generation the channel is serving at that moment.
 */
const openCandles = (
  client: DXLinkClient,
  config: Feed.FeedConfig,
  offer: Offer
): Effect.Effect<OpenedHandle, ChannelFailure> =>
  acquireWired(
    () => new DXLinkFeed(client, FeedContract.HISTORY, feedOptions(config)),
    (feed): OpenedHandle => {
      const candles = new Candles.DXLinkCandles(feed)
      const generation = MutableRef.make(0)
      candles.addListener((series) => {
        offer({ _tag: 'Candles', generation: MutableRef.get(generation), candles: series })
      })
      const protocolChannel = candles.getChannel()
      protocolChannel.addStateChangeListener((state) => {
        offer({ _tag: 'State', state })
      })
      protocolChannel.addErrorListener(offerError(offer))

      return {
        handle: { _tag: 'Candles', candles, generation },
        message: opened(protocolChannel),
      }
    },
    (feed) => {
      feed.close()
    }
  )

const closeHandle = (handle: LiveFeed): void => {
  if (handle._tag === 'Feed') {
    handle.feed.close()
  } else {
    handle.candles.close()
  }
}

/**
 * Open a channel and keep its handle in the card's {@link FeedHandle} for the rest of the
 * scope. When the scope closes the slot is emptied first, then the channel is closed, which
 * sends CHANNEL_CANCEL.
 */
const holdHandle = Effect.fnUntraced(function* (
  open: Effect.Effect<OpenedHandle, ChannelFailure>
): Effect.fn.Return<OpenedHandle, ChannelFailure, Scope.Scope | FeedHandle> {
  const slot = yield* FeedHandle
  const opened = yield* Effect.acquireRelease(open, ({ handle }) =>
    Effect.ignore(attempt(() => closeHandle(handle)))
  )
  yield* slot.publish(opened.handle)

  return opened
})

const emitFailedOpen = (failure: ChannelFailure, emit: Emit): Effect.Effect<void> =>
  Effect.map(reportError({ type: 'CONSOLE', message: failure.message }), (error) => {
    emit(FeedChannelMessage.FailedOpenChannel({ error }))
  })

/**
 * The live side of one FEED channel, on the client `acquireClient` yields: {@link connect}
 * with the lookup of the session's client left to the caller.
 *
 * Within the scope it runs in: the channel's dxLink object is open and its handle is in the
 * card's {@link FeedHandle}, and what the channel reports is emitted in batches. All of that is released
 * with the scope. The result of opening is emitted once: `SucceededOpenChannel`, or
 * `FailedOpenChannel` when the client is not available or the channel could not be built, in
 * which case nothing is left open.
 */
export const connectWith = <E, R>(acquireClient: Effect.Effect<DXLinkClient, E, R>) =>
  Effect.fn('connectWith')(
    function* (
      config: Feed.FeedConfig,
      emit: Emit
    ): Effect.fn.Return<void, ChannelFailure, Scope.Scope | FeedHandle | R> {
      const signals = yield* makeFeedBuffer
      const offer: Offer = signals.offer
      const isChart = config.view === 'Chart'
      const client = yield* Effect.mapError(
        acquireClient,
        () =>
          new ChannelFailure({
            message: isChart
              ? 'Feed chart channel opened without an active connection'
              : 'Feed channel opened without an active connection',
          })
      )
      const openedHandle = yield* holdHandle(
        isChart ? openCandles(client, config, offer) : openFeed(client, config, offer)
      )
      emit(openedHandle.message)
      if (openedHandle.message.channelState !== DXLinkChannelState.CLOSED) {
        yield* pump(signals, emit)
      }
    },
    (effect, _config, emit) =>
      Effect.catchTag(effect, 'ChannelFailure', (failure) => emitFailedOpen(failure, emit))
  )

const connectOnSession = connectWith(Effect.service(DxLinkClient))

/**
 * The live side of one FEED channel, on the client of the current session.
 *
 * A card whose config could not be read opens nothing and reports a failed open.
 */
export const connect: ChannelConnect<FeedLive, FeedChannelMessage, FeedHandle | DxLinkClient> = (
  { maybeConfig },
  emit
) =>
  Option.match(maybeConfig, {
    onNone: () =>
      emitFailedOpen(
        new ChannelFailure({ message: 'The configuration of this Feed channel could not be read' }),
        emit
      ),
    onSome: (config) => connectOnSession(config, emit),
  })
