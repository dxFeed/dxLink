import { Clipboard } from '@effect/platform-browser'
import { Command } from '@effect/ui'
import { Effect, Layer, MutableRef, Option, Schema } from 'effect'

import { type DXLinkFeed, type FeedContract, FeedDataFormat } from '@dxfeed/dxlink-api'
import type { ChannelHandles } from '@dxfeed/dxlink-console-effect-core'

import { ChannelFailure, attempt, describeCause } from '../../lib/failure'
import { Feed } from '../domain'
import { reportFailure } from '../live/failure'
import { type FeedHandle, FeedHandles } from '../live/service'
import { FeedChannelMessage } from './message'
import { CandleSubscription, DataFormatChoice } from './model'

type Handles = ChannelHandles<FeedHandle>

/** The channel's live handle. A channel without one cannot be acted on, which is a failure. */
const liveHandle = (
  handles: Handles,
  channelId: string
): Effect.Effect<FeedHandle, ChannelFailure> =>
  Effect.flatMap(handles.get(channelId), (maybeHandle) =>
    Effect.mapError(
      Effect.fromOption(maybeHandle),
      () => new ChannelFailure({ message: 'The channel has no live feed behind it' })
    )
  )

const withFeed = <A>(
  handles: Handles,
  channelId: string,
  act: (feed: DXLinkFeed<FeedContract.AUTO>) => A
): Effect.Effect<A, ChannelFailure> =>
  Effect.flatMap(liveHandle(handles, channelId), (handle) =>
    handle._tag === 'Feed'
      ? attempt(() => act(handle.feed))
      : Effect.fail(
          new ChannelFailure({
            message: 'The channel is a candle chart and takes no feed subscriptions',
          })
        )
  )

const withCandles = <A>(
  handles: Handles,
  channelId: string,
  act: (handle: Extract<FeedHandle, { _tag: 'Candles' }>) => A
): Effect.Effect<A, ChannelFailure> =>
  Effect.flatMap(liveHandle(handles, channelId), (handle) =>
    handle._tag === 'Candles'
      ? attempt(() => act(handle))
      : Effect.fail(
          new ChannelFailure({
            message: 'The channel is a subscriptions feed and draws no candles',
          })
        )
  )

export class AddSubscription extends Command.Service<AddSubscription>()('feed/AddSubscription', {
  args: { channelId: Schema.String, subscription: Feed.FeedSubscription },
  success: FeedChannelMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(FeedHandles),
      (handles) =>
        ({ channelId, subscription }) =>
          withFeed(handles, channelId, (feed) => {
            feed.addSubscriptions([Feed.toProtocolSubscription(subscription)])
          }).pipe(
            Effect.as(FeedChannelMessage.SucceededAddSubscription({ subscription })),
            Effect.catchTag(
              'ChannelFailure',
              reportFailure((error) => FeedChannelMessage.FailedAddSubscription({ error }))
            )
          )
    )
  )
}

export class RemoveSubscription extends Command.Service<RemoveSubscription>()(
  'feed/RemoveSubscription',
  {
    args: { channelId: Schema.String, subscription: Feed.FeedSubscription },
    success: FeedChannelMessage,
  }
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(FeedHandles),
      (handles) =>
        ({ channelId, subscription }) =>
          withFeed(handles, channelId, (feed) => {
            feed.removeSubscriptions([Feed.toProtocolSubscription(subscription)])
          }).pipe(
            Effect.as(
              FeedChannelMessage.SucceededRemoveSubscription({
                key: Feed.subscriptionKey(subscription),
              })
            ),
            Effect.catchTag(
              'ChannelFailure',
              reportFailure((error) => FeedChannelMessage.FailedRemoveSubscription({ error }))
            )
          )
    )
  )
}

export class ClearSubscriptions extends Command.Service<ClearSubscriptions>()(
  'feed/ClearSubscriptions',
  {
    args: { channelId: Schema.String },
    success: FeedChannelMessage,
  }
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(FeedHandles),
      (handles) =>
        ({ channelId }) =>
          withFeed(handles, channelId, (feed) => {
            feed.clearSubscriptions()
          }).pipe(
            Effect.as(FeedChannelMessage.SucceededClearSubscriptions()),
            Effect.catchTag(
              'ChannelFailure',
              reportFailure((error) => FeedChannelMessage.FailedClearSubscriptions({ error }))
            )
          )
    )
  )
}

const toDataFormat = (choice: DataFormatChoice): Option.Option<FeedDataFormat> => {
  if (choice === 'FULL') {
    return Option.some(FeedDataFormat.FULL)
  }

  return choice === 'COMPACT' ? Option.some(FeedDataFormat.COMPACT) : Option.none()
}

/** The typed aggregation period: `None` when left empty, a failure when it is not a number. */
const parseAggregationPeriod = (
  draft: string
): Effect.Effect<Option.Option<number>, ChannelFailure> => {
  if (draft.trim() === '') {
    return Effect.succeedNone
  }
  const period = Number(draft)

  return Number.isFinite(period)
    ? Effect.succeedSome(period)
    : Effect.fail(new ChannelFailure({ message: `Aggregation period "${draft}" is not a number` }))
}

/** Send the requested configuration; every empty part is left to the server's default. */
export class ConfigureFeed extends Command.Service<ConfigureFeed>()('feed/ConfigureFeed', {
  args: {
    channelId: Schema.String,
    aggregationPeriod: Schema.String,
    dataFormat: DataFormatChoice,
    rows: Schema.Array(Feed.EventFieldRow),
  },
  success: FeedChannelMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(FeedHandles),
      (handles) =>
        ({ channelId, aggregationPeriod, dataFormat, rows }) =>
          Effect.flatMap(parseAggregationPeriod(aggregationPeriod), (maybeAggregationPeriod) =>
            withFeed(handles, channelId, (feed) => {
              feed.configure({
                ...Option.match(maybeAggregationPeriod, {
                  onNone: () => ({}),
                  onSome: (acceptAggregationPeriod) => ({ acceptAggregationPeriod }),
                }),
                ...Option.match(toDataFormat(dataFormat), {
                  onNone: () => ({}),
                  onSome: (acceptDataFormat) => ({ acceptDataFormat }),
                }),
                ...Option.match(Feed.buildAcceptEventFields(rows), {
                  onNone: () => ({}),
                  onSome: (acceptEventFields) => ({ acceptEventFields }),
                }),
              })
            })
          ).pipe(
            Effect.as(FeedChannelMessage.SucceededConfigureFeed()),
            Effect.catchTag(
              'ChannelFailure',
              reportFailure((error) => FeedChannelMessage.FailedConfigureFeed({ error }))
            )
          )
    )
  )
}

/**
 * Replace the candle subscription; what the chart drew for the previous one is dropped.
 *
 * From here on the channel stamps what it reports with `generation`, which is how a report
 * produced under the previous subscription is recognised after this one replaced it.
 */
export class SetCandleSubscription extends Command.Service<SetCandleSubscription>()(
  'feed/SetCandleSubscription',
  {
    args: {
      channelId: Schema.String,
      generation: Schema.Finite,
      subscription: CandleSubscription,
    },
    success: FeedChannelMessage,
  }
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(FeedHandles),
      (handles) =>
        ({ channelId, generation, subscription }) =>
          withCandles(handles, channelId, (handle) => {
            MutableRef.set(handle.generation, generation)
            handle.candles.setSubscription(subscription)
          }).pipe(
            Effect.as(FeedChannelMessage.SucceededSetCandleSubscription({ generation })),
            Effect.catchTag(
              'ChannelFailure',
              reportFailure((error) =>
                FeedChannelMessage.FailedSetCandleSubscription({ generation, error })
              )
            )
          )
    )
  )
}

/** Put the shown events on the clipboard, as text. */
export class CopyEvents extends Command.Service<CopyEvents>()('feed/CopyEvents', {
  args: { text: Schema.String },
  success: FeedChannelMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(Clipboard.Clipboard),
      (clipboard) =>
        ({ text }) =>
          clipboard.writeString(text).pipe(
            Effect.mapError(
              (error) =>
                new ChannelFailure({
                  message: `Could not copy the events: ${describeCause(error.cause)}`,
                })
            ),
            Effect.as(FeedChannelMessage.SucceededCopyEvents()),
            Effect.catchTag(
              'ChannelFailure',
              reportFailure((error) => FeedChannelMessage.FailedCopyEvents({ error }))
            )
          )
    )
  )
}

/** Every FEED Command that acts on a live channel, over the handles they find it in. */
export const feedCommandsLayer = Layer.mergeAll(
  AddSubscription.layer,
  RemoveSubscription.layer,
  ClearSubscriptions.layer,
  ConfigureFeed.layer,
  SetCandleSubscription.layer
)

/** Copying the events, over the browser's clipboard. */
export const copyEventsLayer = CopyEvents.layer.pipe(Layer.provide(Clipboard.layer))
