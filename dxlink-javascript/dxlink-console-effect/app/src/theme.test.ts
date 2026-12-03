import { assert, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'
import { KeyValueStore } from 'effect/persistence'

import { SaveThemeMode } from './main'
import { loadThemeMode } from './theme'

it.layer(SaveThemeMode.layer.pipe(Layer.provideMerge(KeyValueStore.layerMemory)), {
  buildPerTest: true,
})('theme storage', (it) => {
  it.effect('reads nothing before a mode was chosen', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* loadThemeMode, Option.none())
    })
  )

  it.effect('reads back the mode SaveThemeMode kept', () =>
    Effect.gen(function* () {
      yield* SaveThemeMode.make({ mode: 'Dark' }).effect

      assert.deepStrictEqual(yield* loadThemeMode, Option.some('Dark'))
    })
  )

  it.effect('ignores a stored value that is not a mode', () =>
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore
      yield* store.set('dxlink-console-theme', 'Sepia')

      assert.deepStrictEqual(yield* loadThemeMode, Option.none())
    })
  )
})
