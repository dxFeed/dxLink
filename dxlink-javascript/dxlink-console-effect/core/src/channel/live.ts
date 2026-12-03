import { Subscription } from 'effect/ui'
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
 *
 * **`channel` is read once.** It is the value of the render that first listed the entry, and
 * a later render with a different `channel` does not reach a running `connect`: the key is the
 * card's id only. So pass what the channel is opened with, which never changes for a card —
 * its decoded config — and send later changes to the live object through a Command. Should a
 * card ever need a different channel, it must unlist the entry and list it again.
 *
 * **What `connect` emits is buffered up to {@link LIVE_BUFFER_SIZE} messages**, the oldest
 * dropped beyond that. `emit` is called from dxLink's listeners, which cannot wait, while the
 * runtime may take messages slowly — a throttled background tab — so an unbounded buffer
 * could grow without limit. Emit few, coalesced messages (a batch per interval, the latest
 * snapshot) so the bound is never reached in practice.
 */
/**
 * How many messages a channel's `connect` may have emitted that its Channel has not yet taken.
 * At a few coalesced batches a second this is minutes of backlog.
 */
export const LIVE_BUFFER_SIZE = 1024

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
    Stream.callback<M, never, R>(
      (queue) =>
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
        ),
      { bufferSize: LIVE_BUFFER_SIZE, strategy: 'sliding' }
    )
  )
