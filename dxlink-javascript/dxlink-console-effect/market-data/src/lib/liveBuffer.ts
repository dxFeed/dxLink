import { type Duration, Effect, MutableRef, Queue, Stream } from 'effect'

/**
 * Where a live channel's listeners leave what they report until it is let through, coalesced
 * as it arrives.
 *
 * dxLink calls its listeners synchronously and as often as the server sends, while the
 * console lets a channel's reports through in batches a few times a second. Everything a
 * listener reports waits here meanwhile, and `merge` folds each new signal into what is
 * already waiting — a DOM snapshot replaces the previous one, a FEED event replaces the
 * previous event of its row — so what waits is bounded by what the next batch can show, not
 * by how fast the server sends.
 */
export type LiveBuffer<Signal, Pending = Signal> = Readonly<{
  /** Called from a dxLink listener: fold `signal` into what waits for the next batch. */
  offer: (signal: Signal) => void
  /**
   * The batches, in order: each starts at the first signal offered after the previous one
   * was taken, waits `window` for more, and holds everything offered by then.
   */
  batches: (window: Duration.Input) => Stream.Stream<ReadonlyArray<Pending>>
}>

/**
 * Fold one signal into what waits for the next batch, in place. The array is the buffer's own
 * until the batch is taken, so `merge` may change it and what it holds.
 */
export type Merge<Signal, Pending = Signal> = (pending: Array<Pending>, signal: Signal) => void

/** A buffer that folds what is offered with `merge`. */
export const makeLiveBuffer = <Signal, Pending = Signal>(
  merge: Merge<Signal, Pending>
): Effect.Effect<LiveBuffer<Signal, Pending>> =>
  Effect.map(Queue.dropping<void>(1), (wake): LiveBuffer<Signal, Pending> => {
    // NOTE: a `MutableRef`, because `offer` runs inside dxLink's synchronous listeners, where
    // no Effect is running. The wake-up queue holds at most one signal: one per batch, offered
    // when the first signal of that batch arrives.
    const pending = MutableRef.make<Array<Pending>>([])

    const take = Effect.sync(() => {
      const batch = MutableRef.get(pending)
      MutableRef.set(pending, [])

      return batch
    })

    return {
      offer: (signal) => {
        const waiting = MutableRef.get(pending)
        const isFirst = waiting.length === 0
        merge(waiting, signal)
        if (isFirst) {
          Queue.offerUnsafe(wake, undefined)
        }
      },
      batches: (window) =>
        Stream.fromEffectRepeat(
          Queue.take(wake).pipe(Effect.andThen(Effect.sleep(window)), Effect.andThen(take))
        ),
    }
  })

/** What `merge` makes of a sequence of signals, for code that has them all at hand. */
export const mergeAll = <Signal, Pending = Signal>(
  signals: Iterable<Signal>,
  merge: Merge<Signal, Pending>
): ReadonlyArray<Pending> => {
  const pending: Array<Pending> = []
  for (const signal of signals) {
    merge(pending, signal)
  }

  return pending
}
