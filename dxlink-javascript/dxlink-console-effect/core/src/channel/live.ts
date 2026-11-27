import { Subscription } from '@effect/ui'
import { Cause, Effect, Queue, Stream } from 'effect'

import { type ReportedError, reportError } from '../domain/error'
import type { ChannelConnect } from './plugin'

/**
 * The live work of one channel, as an entry of the Channel component's `subscriptions`.
 *
 * List it while the card is open and needs a connection:
 *
 * ```ts
 * subscriptions: ({ model }) => [
 *   model.card._tag === 'Open' && needsConnection(model) &&
 *     channelLive({
 *       channelId: model.channelId,
 *       channel: model,
 *       connect,
 *       onDefect: (error) => ChannelMessage.FailedChannelConnector({ error }),
 *     }),
 * ]
 * ```
 *
 * `connect` runs in a scope of its own when the entry is first listed, with the `channel` of
 * that render, and every message it emits reaches the Channel's `update`. The scope closes,
 * releasing what `connect` acquired, when `connect` finishes, when the entry is no longer
 * listed (the card closed, the protocol channel ended) or when the component unmounts (the
 * session ended). A finished `connect` is not started again while the entry stays listed.
 * A defect in `connect` is stamped as a `CHANNEL_FAILED` error and delivered as
 * `onDefect(error)`, instead of failing the component.
 */
export const channelLive = <Channel, M, R>(
  options: Readonly<{
    /** The card's id: the Subscription's key, so each card runs its own. */
    channelId: string
    channel: Channel
    connect: ChannelConnect<Channel, M, R>
    onDefect: (error: ReportedError) => M
  }>
): Subscription.Subscription<M, R> =>
  Subscription.make('live', options.channelId, (channelId) =>
    Stream.callback<M, never, R>((queue) =>
      Effect.suspend(() =>
        options.connect(options.channel, (message) => {
          Queue.offerUnsafe(queue, message)
        })
      ).pipe(
        Effect.scoped,
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.flatMap(
                reportError({
                  type: 'CHANNEL_FAILED',
                  message: `Channel ${channelId}: ${Cause.pretty(cause)}`,
                }),
                (error) => Queue.offer(queue, options.onDefect(error))
              )
        ),
        Effect.andThen(Queue.end(queue))
      )
    )
  )
