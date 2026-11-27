import { Effect, Option, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'

/** What the theme switcher offers. `System` follows the OS preference as it changes. */
export const ThemeMode = Schema.Literals(['System', 'Light', 'Dark'])
export type ThemeMode = typeof ThemeMode.Type

export const THEME_MODES: ReadonlyArray<ThemeMode> = ['System', 'Light', 'Dark']

const THEME_STORAGE_KEY = 'dxlink-console-theme'

export const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)'

/** The mode the user chose on an earlier visit; `None` when nothing valid is stored. */
export const loadThemeMode: Effect.Effect<
  Option.Option<ThemeMode>,
  never,
  KeyValueStore.KeyValueStore
> = Effect.gen(function* () {
  const store = yield* KeyValueStore.KeyValueStore
  const stored = yield* store.get(THEME_STORAGE_KEY)

  return Option.filter(Option.fromNullishOr(stored), Schema.is(ThemeMode))
}).pipe(Effect.orElseSucceed(() => Option.none<ThemeMode>()))

/** Keep the chosen mode for the next visit. Storage that refuses the write is not an error. */
export const saveThemeMode = Effect.fn('saveThemeMode')(function* (
  mode: ThemeMode
): Effect.fn.Return<void, never, KeyValueStore.KeyValueStore> {
  const store = yield* KeyValueStore.KeyValueStore
  yield* Effect.ignore(store.set(THEME_STORAGE_KEY, mode))
})

export const isDark = (mode: ThemeMode, prefersDark: boolean): boolean =>
  mode === 'Dark' || (mode === 'System' && prefersDark)
