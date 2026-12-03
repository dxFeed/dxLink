import { Clipboard } from '@effect/platform-browser'
import { Command } from 'effect/ui'
import { Effect, Layer, MutableRef, Option, Schema } from 'effect'

import { type DXLinkFeed, type FeedContract, FeedDataFormat } from '@dxfeed/dxlink-api'

import { ChannelFailure, attempt, describeCause } from '../../lib/failure'
import { Feed } from '../domain'
import { reportFailure } from '../live/failure'
import { FeedHandle, type LiveFeed } from '../live/service'
import { FeedChannelMessage } from './message'
import { CandleSubscription, DataFormatChoice } from './model'

type Slot = FeedHandle['Service']

/**
 * The live objects of the card that issued the Command. A card without them cannot be acted
 * on, which is a failure.
 */
const liveHandle = (slot: Slot): Effect.Effect<LiveFeed, ChannelFailure> =>
  Effect.flatMap(slot.get, (maybeHandle) =>
    Effect.mapError(
      Effect.fromOption(maybeHandle),
      () => new ChannelFailure({ message: 'The channel has no live feed behind it' })
    )
  )

const withFeed = <A>(
  slot: Slot,
  act: (feed: DXLinkFeed<FeedContract.AUTO>) => A
): Effect.Effect<A, ChannelFailure> =>
  Effect.flatMap(liveHandle(slot), (handle) =>
    handle._tag === 'Feed'
      ? attempt(() => act(handle.feed))
      : Effect.fail(
          new ChannelFailure({
            message: 'The channel is a candle chart and takes no feed subscriptions',
          })
        )
  )

const withCandles = <A>(
  slot: Slot,
  act: (handle: Extract<LiveFeed, { _tag: 'Candles' }>) => A
): Effect.Effect<A, ChannelFailure> =>
  Effect.flatMap(liveHandle(slot), (handle) =>
    handle._tag === 'Candles'
      ? attempt(() => act(handle))
      : Effect.fail(
          new ChannelFailure({
            message: 'The channel is a subscriptions feed and draws no candles',
          })
        )
  )

export class AddSubscription extends Command.Service<AddSubscription>()('feed/AddSubscription', {
  args: { subscription: Feed.FeedSubscription },
  success: FeedChannelMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(FeedHandle),
      (slot) =>
        ({ subscription }) =>
          withFeed(slot, (feed) => {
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
    args: { subscription: Feed.FeedSubscription },
    success: FeedChannelMessage,
  }
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(FeedHandle),
      (slot) =>
        ({ subscription }) =>
          withFeed(slot, (feed) => {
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
    success: FeedChannelMessage,
  }
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(FeedHandle),
      (slot) => () =>
        withFeed(slot, (feed) => {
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
    aggregationPeriod: Schema.String,
    dataFormat: DataFormatChoice,
    rows: Schema.Array(Feed.EventFieldRow),
  },
  success: FeedChannelMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(FeedHandle),
      (slot) =>
        ({ aggregationPeriod, dataFormat, rows }) =>
          Effect.flatMap(parseAggregationPeriod(aggregationPeriod), (maybeAggregationPeriod) =>
            withFeed(slot, (feed) => {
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
      generation: Schema.Finite,
      subscription: CandleSubscription,
    },
    success: FeedChannelMessage,
  }
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(FeedHandle),
      (slot) =>
        ({ generation, subscription }) =>
          withCandles(slot, (handle) => {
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

/**
 * Every FEED Command that acts on a live channel, over the card's {@link FeedHandle} they find
 * it in. Provide it with that slot, once per card.
 */
export const feedCommandsLayer = Layer.mergeAll(
  AddSubscription.layer,
  RemoveSubscription.layer,
  ClearSubscriptions.layer,
  ConfigureFeed.layer,
  SetCandleSubscription.layer
)

/** Copying the events, over the browser's clipboard. */
export const copyEventsLayer = CopyEvents.layer.pipe(Layer.provide(Clipboard.layer))
