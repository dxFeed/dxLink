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
  DxLinkClient,
  describeChannelParameters,
  reportError,
} from '@dxfeed/dxlink-console-foldkit-core'

import { Candles, Feed } from '../domain'
import { attempt } from '../live/failure'
import { type FeedHandle, FeedHandles } from '../live/service'
import { FeedChannelMessage } from './message'
import { type AppliedConfig, type FeedChannelModel, View } from './model'

/** How long incoming signals are gathered before they become Messages: about ten a second. */
const FLUSH_INTERVAL = Duration.millis(100)

/** Upper bound of one gathered batch; a busier feed simply flushes sooner. */
const MAX_BATCH = 4096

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

/**
 * Turn the signals of one channel into its Messages for as long as it runs. Signals are
 * gathered for {@link FLUSH_INTERVAL} and coalesced, which bounds how often a busy feed can
 * make the console update and render.
 */
const pump = (
  signals: Queue.Dequeue<FeedSignal>,
  emit: (message: FeedChannelMessage) => void
): Effect.Effect<void> =>
  Stream.fromQueue(signals).pipe(
    Stream.takeUntil(
      (signal) => signal._tag === 'State' && signal.state === DXLinkChannelState.CLOSED
    ),
    Stream.groupedWithin(MAX_BATCH, FLUSH_INTERVAL),
    Stream.runForEach((batch) =>
      Effect.forEach(
        coalesce(batch),
        (signal) =>
          Effect.flatMap(toMessage(signal), (message) =>
            Effect.sync(() => {
              emit(message)
            })
          ),
        { discard: true }
      )
    )
  )

/** Feed and space are omitted from the protocol when empty; DEBUG puts the traffic in the log. */
const feedOptions = (feed: string, space: string) => ({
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
): Effect.Effect<Wired, string> =>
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
  channel: FeedChannelModel,
  offer: Offer
): Effect.Effect<OpenedHandle, string> =>
  acquireWired(
    () => new DXLinkFeed(client, FeedContract.AUTO, feedOptions(channel.feed, channel.space)),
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
 * Open the candle aggregator behind the chart view. What it reports is
 * stamped with the generation the channel is serving at that moment.
 */
const openCandles = (
  client: DXLinkClient,
  channel: FeedChannelModel,
  offer: Offer
): Effect.Effect<OpenedHandle, string> =>
  acquireWired(
    () => new Candles.DXLinkCandles(client, feedOptions(channel.feed, channel.space)),
    (candles): OpenedHandle => {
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
    (candles) => {
      candles.close()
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
const holdHandle = (
  channelId: string,
  open: Effect.Effect<OpenedHandle, string>
): Effect.Effect<OpenedHandle, string, Scope.Scope | FeedHandles> =>
  Effect.gen(function* () {
    const handles = yield* FeedHandles

    return yield* Effect.acquireRelease(
      Effect.tap(open, ({ handle }) => handles.put(channelId, handle)),
      ({ handle }) =>
        Effect.andThen(handles.take(channelId), Effect.ignore(attempt(() => closeHandle(handle))))
    )
  })

/**
 * The live side of one FEED channel, on the client `acquireClient` yields.
 *
 * Within the scope it runs in: the channel's dxLink object is open and its handle is in the
 * handles service, what the channel
 * reports is emitted in batches. All of that is released with the scope. The result of
 * opening is emitted once: `SucceededOpenChannel`, or `FailedOpenChannel` when the client is
 * not available or the channel could not be built, in which case nothing is left open.
 */
export const connectWith =
  <E, R>(acquireClient: Effect.Effect<DXLinkClient, E, R>) =>
  (
    channel: FeedChannelModel,
    emit: (message: FeedChannelMessage) => void
  ): Effect.Effect<void, never, Scope.Scope | FeedHandles | R> =>
    Effect.gen(function* () {
      const signals = yield* Effect.acquireRelease(Queue.unbounded<FeedSignal>(), Queue.shutdown)
      const offer: Offer = (signal) => {
        Queue.offerUnsafe(signals, signal)
      }
      const client = yield* Effect.mapError(acquireClient, () =>
        View.match(channel.view, {
          Subscriptions: () => 'Feed channel opened without an active connection',
          Chart: () => 'Feed chart channel opened without an active connection',
        })
      )
      const openedHandle = yield* View.match(channel.view, {
        Subscriptions: () => holdHandle(channel.channelId, openFeed(client, channel, offer)),
        Chart: () => holdHandle(channel.channelId, openCandles(client, channel, offer)),
      })
      emit(openedHandle.message)
      if (openedHandle.message.channelState !== DXLinkChannelState.CLOSED) {
        yield* pump(signals, emit)
      }
    }).pipe(
      Effect.catch((reason) =>
        Effect.map(reportError({ type: 'CONSOLE', message: reason }), (error) => {
          emit(FeedChannelMessage.FailedOpenChannel({ error }))
        })
      )
    )

/** The live side of one FEED channel, on the client of the current session. */
export const connect = connectWith(Effect.service(DxLinkClient))
