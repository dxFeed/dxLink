import { Effect, Schema } from 'effect'

/**
 * Why a channel could not do what it was asked: a dxLink call threw, or the console found
 * nothing to act on. `message` is what the channel's error log shows.
 */
export class ChannelFailure extends Schema.TaggedError<ChannelFailure>()('ChannelFailure', {
  message: Schema.String,
}) {}

/** What a thrown value says about itself. */
export const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : globalThis.String(cause)

/** Run a dxLink call, which may throw, as an Effect that fails with what it threw. */
export const attempt = <A>(act: () => A): Effect.Effect<A, ChannelFailure> =>
  Effect.try({
    try: act,
    catch: (cause) => new ChannelFailure({ message: describeCause(cause) }),
  })
