import { UiSchema } from 'effect/ui'
import { Array, Duration, Effect, Option, Schema, type Scope, Stream, pipe } from 'effect'

import {
  DXLinkChannelState,
  type DXLinkClient,
  DXLinkDepthOfMarket,
  type DXLinkError,
  DXLinkLogLevel,
  type DepthOfMarketConfig,
  type DepthOfMarketOrder,
} from '@dxfeed/dxlink-api'
import {
  type ChannelConnect,
  DxLinkClient,
  describeChannelParameters,
  reportError,
} from '@dxfeed/dxlink-console-effect-core'

import { ChannelFailure, attempt } from '../../lib/failure'
import { type LiveBuffer, makeLiveBuffer, mergeAll } from '../../lib/liveBuffer'
import { Book, Config, Ladder } from '../domain'
import { reportFailure } from '../failure'
import { DomHandle } from '../service'
import { DomChannelMessage } from './message'
import { ChannelState } from './model'

type Emit = (message: DomChannelMessage) => void

/** What the live side of a card starts from: `None` when the card's config could not be read. */
export type DomLive = Readonly<{ maybeConfig: Option.Option<Config.DomConfig> }>

/** How long events are gathered before they are let through (~10 fps). */
const FLUSH_INTERVAL = Duration.millis(100)

/** What a live DOM channel reports through its listeners, before it becomes a Message. */
export const DomEvent = UiSchema.TaggedEnum({
  Snapshot: { snapshot: Book.DomSnapshot },
  ChangedState: { channelState: ChannelState },
  ChangedConfig: { applied: Config.AppliedConfig },
  Failed: { type: Schema.String, message: Schema.String },
})
export type DomEvent = typeof DomEvent.Type

const isClosure = (event: DomEvent): boolean =>
  event._tag === 'ChangedState' && event.channelState === DXLinkChannelState.CLOSED

/**
 * Fold one event into those waiting for the next batch: a snapshot replaces the one waiting
 * before it, if any, and takes its place at the end.
 *
 * A snapshot is a full replacement of the book, so within one batch only the last one can
 * ever be seen, and at most one waits. Everything else — state and configuration changes,
 * errors — keeps its place and its order. Nothing joins once the protocol closed the channel:
 * nothing after its closure is let through, and a later snapshot must not take the place of
 * the last book before it.
 */
export const mergeDomEvent = (pending: Array<DomEvent>, event: DomEvent): void => {
  if (pending.some(isClosure)) {
    return
  }
  if (event._tag === 'Snapshot') {
    const previous = pending.findIndex((waiting) => waiting._tag === 'Snapshot')
    if (previous !== -1) {
      pending.splice(previous, 1)
    }
  }
  pending.push(event)
}

/** The events one batch lets through: {@link mergeDomEvent} applied to each in turn. */
export const coalesceSnapshots = (events: ReadonlyArray<DomEvent>): ReadonlyArray<DomEvent> =>
  mergeAll(events, mergeDomEvent)

const toMessage = (event: DomEvent): Effect.Effect<DomChannelMessage> =>
  DomEvent.match(event, {
    Snapshot: ({ snapshot }) => Effect.succeed(DomChannelMessage.ReceivedSnapshot({ snapshot })),
    ChangedState: ({ channelState }) =>
      Effect.succeed(DomChannelMessage.ChangedChannelState({ channelState })),
    ChangedConfig: ({ applied }) =>
      Effect.succeed(DomChannelMessage.ChangedAppliedConfig({ applied })),
    Failed: ({ type, message }) =>
      Effect.map(reportError({ type, message }), (error) =>
        DomChannelMessage.ReportedChannelError({ error })
      ),
  })

/** Where a channel's listeners leave their events: the latest snapshot wins. */
export const makeDomBuffer: Effect.Effect<LiveBuffer<DomEvent>> = makeLiveBuffer(mergeDomEvent)

/**
 * Emit what a live channel reports, for as long as this Effect runs, up to its closure.
 *
 * Events are gathered for {@link FLUSH_INTERVAL}, with the snapshots already coalesced to the
 * latest as they arrived, so a busy book updates the Model about ten times a second however
 * fast the server sends, and holds one book in between. An error is stamped with the time its
 * batch is let through.
 */
export const forwardEvents = (events: LiveBuffer<DomEvent>, emit: Emit): Effect.Effect<void> =>
  pipe(
    events.batches(FLUSH_INTERVAL),
    Stream.flattenIterable,
    Stream.takeUntil(isClosure),
    Stream.mapEffect(toMessage),
    Stream.runForEach((message) => Effect.sync(() => emit(message)))
  )

/** A live DOM channel and the way to stop listening to it. */
export type ListenedDom = Readonly<{
  dom: DXLinkDepthOfMarket
  detach: () => void
}>

/**
 * Stop listening to a live channel and close it. The channel is closed even when removing a
 * listener throws.
 */
const release = Effect.fnUntraced(function* ({ dom, detach }: ListenedDom) {
  const detached = yield* Effect.exit(attempt(detach))
  yield* attempt(() => dom.close())

  return yield* detached
})

/** A live channel that is being listened to, and what it said about itself when it opened. */
export type OpenedDom = Readonly<{
  handle: ListenedDom
  succeeded: Extract<DomChannelMessage, { _tag: 'SucceededOpenDomChannel' }>
}>

/**
 * Open the protocol channel a card asks for and start listening to it.
 *
 * Everything the channel reports afterwards is offered to `events`. The log level is DEBUG
 * because a debug console wants the protocol traffic in the browser log.
 *
 * The result is a live channel with every listener attached, or a failure with nothing left
 * behind: a channel that was constructed but could not be listened to or read is closed
 * before the Effect fails.
 */
export const openDom = Effect.fnUntraced(function* (
  client: DXLinkClient,
  config: Config.DomConfig,
  events: LiveBuffer<DomEvent>
): Effect.fn.Return<OpenedDom, ChannelFailure> {
  const dom = yield* attempt(
    () =>
      new DXLinkDepthOfMarket(
        client,
        { symbol: config.symbol, sources: Array.fromIterable(Ladder.parseList(config.source)) },
        {
          ...(config.feed === '' ? {} : { feed: config.feed }),
          ...(config.space === '' ? {} : { space: config.space }),
          logLevel: DXLinkLogLevel.DEBUG,
        }
      )
  )

  const handleSnapshot = (
    time: number,
    bids: ReadonlyArray<DepthOfMarketOrder>,
    asks: ReadonlyArray<DepthOfMarketOrder>
  ) => {
    events.offer(
      DomEvent.Snapshot({
        snapshot: { time, bids: Book.toOrders(bids), asks: Book.toOrders(asks) },
      })
    )
  }
  const handleConfig = (applied: DepthOfMarketConfig) => {
    events.offer(DomEvent.ChangedConfig({ applied: Config.toAppliedConfig(applied) }))
  }
  const handleState = (channelState: DXLinkChannelState) => {
    events.offer(DomEvent.ChangedState({ channelState }))
  }
  const handleError = (error: DXLinkError) => {
    events.offer(DomEvent.Failed({ type: error.type, message: error.message }))
  }
  const handle: ListenedDom = {
    dom,
    detach: () => {
      dom.removeSnapshotListener(handleSnapshot)
      dom.removeConfigChangeListener(handleConfig)
      dom.removeStateChangeListener(handleState)
      dom.getChannel().removeErrorListener(handleError)
    },
  }

  const succeeded = yield* attempt(() => {
    dom.addSnapshotListener(handleSnapshot)
    dom.addConfigChangeListener(handleConfig)
    dom.addStateChangeListener(handleState)
    dom.getChannel().addErrorListener(handleError)

    return DomChannelMessage.SucceededOpenDomChannel({
      protocolChannelId: dom.id,
      parameters: describeChannelParameters(dom.getChannel().parameters),
      channelState: dom.getState(),
      applied: Config.toAppliedConfig(dom.getConfig()),
    })
  }).pipe(Effect.tapError(() => Effect.ignore(release(handle))))

  return { handle, succeeded }
})

/**
 * Hold a live channel for the lifetime of the scope.
 *
 * While the scope is open the channel is in the card's {@link DomHandle}, where the Commands
 * of the card find it. When the scope closes the slot is emptied first, then the listeners
 * are detached and the protocol channel is closed. A channel that fails to open publishes
 * nothing.
 */
export const acquireHandle = Effect.fnUntraced(function* <
  Acquired extends Readonly<{ handle: ListenedDom }>,
  E,
>(open: Effect.Effect<Acquired, E>): Effect.fn.Return<Acquired, E, Scope.Scope | DomHandle> {
  const slot = yield* DomHandle
  const acquired = yield* Effect.acquireRelease(open, ({ handle }) =>
    Effect.ignore(release(handle))
  )
  yield* slot.publish(acquired.handle.dom)

  return acquired
})

const emitFailedOpen = (failure: ChannelFailure, emit: Emit): Effect.Effect<void> =>
  Effect.map(reportFailure(failure), (error) => {
    emit(DomChannelMessage.FailedOpenDomChannel({ error }))
  })

/**
 * The live side of one DOM channel on a given client: {@link connect} without the lookup of
 * the session's client.
 */
export const connectWith = Effect.fn('connectWith')(
  function* (
    client: DXLinkClient,
    config: Config.DomConfig,
    emit: Emit
  ): Effect.fn.Return<void, ChannelFailure, Scope.Scope | DomHandle> {
    const events = yield* makeDomBuffer
    const opened = yield* acquireHandle(openDom(client, config, events))

    emit(opened.succeeded)
    if (opened.succeeded.channelState !== DXLinkChannelState.CLOSED) {
      yield* forwardEvents(events, emit)
    }
  },
  (effect, _client, _channel, emit) =>
    Effect.catchTag(effect, 'ChannelFailure', (failure) => emitFailedOpen(failure, emit))
)

/**
 * The live side of one DOM channel.
 *
 * Opens the protocol channel the card was created for and reports the result as
 * `SucceededOpenDomChannel` or `FailedOpenDomChannel`. From then until the scope closes it
 * emits what the channel reports — snapshots, state and configuration changes, errors — in
 * batches, and keeps the channel in the card's {@link DomHandle}. Closing the scope closes
 * the protocol channel.
 */
export const connect: ChannelConnect<DomLive, DomChannelMessage, DomHandle | DxLinkClient> = (
  { maybeConfig },
  emit
) =>
  Option.match(maybeConfig, {
    onNone: () =>
      emitFailedOpen(
        new ChannelFailure({ message: 'The configuration of this DOM channel could not be read' }),
        emit
      ),
    onSome: (config) =>
      Effect.flatMap(Effect.service(DxLinkClient), (client) => connectWith(client, config, emit)),
  })
