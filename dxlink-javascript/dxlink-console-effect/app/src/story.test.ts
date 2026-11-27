import { Component } from '@effect/ui'
import { Story } from '@effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'

import { builtinConsoleConfig } from '@dxfeed/dxlink-console-effect-core'

import { AppMessage, type AppProps, SaveThemeMode, makeApp } from './main'

const { App } = makeApp([])

const props: AppProps = {
  config: { ...builtinConsoleConfig(), wsUrl: 'wss://flags.test' },
  initialThemeMode: 'System',
}

describe('init', () => {
  it.effect('with no stored choice the theme follows the system', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(App, props)

      assert.strictEqual(s.model.themeMode, 'System')
      assert.isFalse(s.model.prefersDark)
    })
  )

  it.effect('a stored choice wins over the system preference', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(App, { ...props, initialThemeMode: 'Light' })

      assert.strictEqual(s.model.themeMode, 'Light')
    })
  )
})

describe('theme', () => {
  it.effect('choosing a mode applies it and saves it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(App, props)
      s.send(AppMessage.SelectedThemeMode({ mode: 'Dark' })).expectExact(SaveThemeMode)
      assert.deepStrictEqual(s.pending[0]?.command.args, { mode: 'Dark' })
      s.resolve(SaveThemeMode, Component.noop)

      assert.strictEqual(s.model.themeMode, 'Dark')
    })
  )

  it.effect('a change of the system preference is tracked without changing the mode', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(App, props)
      s.send(AppMessage.ChangedSystemTheme({ prefersDark: true }))

      assert.isTrue(s.model.prefersDark)
      assert.strictEqual(s.model.themeMode, 'System')
    })
  )
})
