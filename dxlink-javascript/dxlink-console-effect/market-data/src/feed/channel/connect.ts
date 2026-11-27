import {
  Array,
  Duration,
  Effect,
  Match,
  MutableRef,
  Option,
  Queue,
  type Scope,
  Stream,
} from 'effect'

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
import { Candles, Feed } from '../domain'
import { type FeedHandle, FeedHandles } from '../live/service'
import { FeedChannelMessage } from './message'
import type { AppliedConfig } from './model'

/** How long incoming signals are gathered before they become Messages: about ten a second. */
const FLUSH_INTERVAL = Duration.millis(100)

/** Upper bound of one gathered batch; a busier feed simply flushes sooner. */
const MAX_BATCH = 4096

type Emit = (message: FeedChannelMessage) => void

/** The card a live FEED channel is opened for: its id, and the config it was opened with. */
export type FeedTarget = Readonly<{ channelId: string; config: Feed.FeedConfig }>

/** What the live side of a card starts from: `None` when the card's config could not be read. */
export type FeedLive = Readonly<{
  channelId: string
  maybeConfig: Option.Option<Feed.FeedConfig>
}>

/**
 * What a live FEED channel reports, as its listeners see it. Signals are gathered into
 * batches before they become Messages, which is where event bursts are coalesced and errors
 * are stamped.
 */
export type FeedSignal =
  | Readonly<{ _tag: 'Events'; events: ReadonlyArray<FeedEventData> }>
  | Readonly<{ _tag: 'Config'; config: AppliedFeedConfig }>
  | Readonly<{ _tag: 'State'; state: DXLinkChannelState }>
  | Readonly<{ _tag: 'Error'; type: string; message: string }>
  | Readonly<{ _tag: 'Candles'; generation: number; candles: ReadonlyArray<Candles.Candle> }>

/**
 * Merge runs of event signals within one gathered batch.
 *
 * An event signal joins the signal before it when that one carries events too, so a burst of
 * frames costs one Message — and one render — while the order of events relative to a config
 * or state change is kept.
 */
export const coalesce = (signals: ReadonlyArray<FeedSignal>): ReadonlyArray<FeedSignal> =>
  Array.reduce(signals, Array.empty<FeedSignal>(), (merged, signal) =>
    Option.match(Array.last(merged), {
      onNone: () => Array.append(merged, signal),
      onSome: (previous) => {
        if (
          previous._tag === 'Candles' &&
          signal._tag === 'Candles' &&
          previous.generation === signal.generation
        ) {
          return Array.append(Array.dropRight(merged, 1), signal)
        }
        if (previous._tag !== 'Events' || signal._tag !== 'Events') {
          return Array.append(merged, signal)
        }
        const joined: FeedSignal = {
          _tag: 'Events',
          events: [...previous.events, ...signal.events],
        }

        return Array.append(Array.dropRight(merged, 1), joined)
      },
    })
  )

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
 * Turn the signals of one channel into its Messages for as long as it runs. Signals are
 * gathered for {@link FLUSH_INTERVAL} and coalesced, which bounds how often a busy feed can
 * make the console update and render.
 */
const pump = (signals: Queue.Dequeue<FeedSignal>, emit: Emit): Effect.Effect<void> =>
  Stream.fromQueue(signals).pipe(
    Stream.takeUntil(
      (signal) => signal._tag === 'State' && signal.state === DXLinkChannelState.CLOSED
    ),
    Stream.groupedWithin(MAX_BATCH, FLUSH_INTERVAL),
    Stream.runForEach((batch) =>
      Effect.forEach(coalesce(batch), (signal) => emitSignal(signal, emit), { discard: true })
    )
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
  handle: FeedHandle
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

const closeHandle = (handle: FeedHandle): void => {
  if (handle._tag === 'Feed') {
    handle.feed.close()
  } else {
    handle.candles.close()
  }
}

/**
 * Open a channel and keep its handle in the handles service for the rest of the scope. The
 * finalizer removes the handle and closes the channel, which sends CHANNEL_CANCEL.
 */
const holdHandle = Effect.fnUntraced(function* (
  channelId: string,
  open: Effect.Effect<OpenedHandle, ChannelFailure>
): Effect.fn.Return<OpenedHandle, ChannelFailure, Scope.Scope | FeedHandles> {
  const handles = yield* FeedHandles

  return yield* Effect.acquireRelease(
    Effect.tap(open, ({ handle }) => handles.put(channelId, handle)),
    ({ handle }) =>
      Effect.andThen(handles.take(channelId), Effect.ignore(attempt(() => closeHandle(handle))))
  )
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
 * handles service, and what the channel reports is emitted in batches. All of that is released
 * with the scope. The result of opening is emitted once: `SucceededOpenChannel`, or
 * `FailedOpenChannel` when the client is not available or the channel could not be built, in
 * which case nothing is left open.
 */
export const connectWith = <E, R>(acquireClient: Effect.Effect<DXLinkClient, E, R>) =>
  Effect.fn('connectWith')(
    function* (
      channel: FeedTarget,
      emit: Emit
    ): Effect.fn.Return<void, ChannelFailure, Scope.Scope | FeedHandles | R> {
      const signals = yield* Effect.acquireRelease(Queue.unbounded<FeedSignal>(), Queue.shutdown)
      const offer: Offer = (signal) => {
        Queue.offerUnsafe(signals, signal)
      }
      const isChart = channel.config.view === 'Chart'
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
        channel.channelId,
        isChart
          ? openCandles(client, channel.config, offer)
          : openFeed(client, channel.config, offer)
      )
      emit(openedHandle.message)
      if (openedHandle.message.channelState !== DXLinkChannelState.CLOSED) {
        yield* pump(signals, emit)
      }
    },
    (effect, _channel, emit) =>
      Effect.catchTag(effect, 'ChannelFailure', (failure) => emitFailedOpen(failure, emit))
  )

const connectOnSession = connectWith(Effect.service(DxLinkClient))

/**
 * The live side of one FEED channel, on the client of the current session.
 *
 * A card whose config could not be read opens nothing and reports a failed open.
 */
export const connect: ChannelConnect<FeedLive, FeedChannelMessage, FeedHandles | DxLinkClient> = (
  { channelId, maybeConfig },
  emit
) =>
  Option.match(maybeConfig, {
    onNone: () =>
      emitFailedOpen(
        new ChannelFailure({ message: 'The configuration of this Feed channel could not be read' }),
        emit
      ),
    onSome: (config) => connectOnSession({ channelId, config }, emit),
  })
