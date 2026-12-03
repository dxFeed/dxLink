import { Array, Effect, Logger } from 'effect'

/** Run an Effect with a logger that keeps the warnings it logs, in order, for a test to read. */
export const collectWarnings = Effect.fnUntraced(function* <A, E>(
  effect: Effect.Effect<A, E>
): Effect.fn.Return<Readonly<{ value: A; warnings: ReadonlyArray<string> }>, E> {
  const warnings: Array<string> = []
  const logger = Logger.make(({ logLevel, message }) => {
    if (logLevel === 'Warn') {
      warnings.push(Array.join(Array.map(Array.ensure(message), globalThis.String), ' '))
    }
  })
  const value = yield* Effect.provide(effect, Logger.layer([logger]))

  return { value, warnings }
})
