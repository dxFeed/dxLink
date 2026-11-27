import { Component } from '@effect/ui'
import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import { describe, it } from '@effect/vitest'
import { Effect } from 'effect'

import { builtinConsoleConfig } from '@dxfeed/dxlink-console-effect-core'

import { type AppProps, SaveThemeMode, makeApp } from './main'

const { App } = makeApp([])

const props: AppProps = {
  config: { ...builtinConsoleConfig(), wsUrl: 'wss://flags.test' },
  initialThemeMode: 'System',
}

const themeButton = (name: string) => HtmlLocator.role('button', { name: `${name} theme` })

describe('app shell', () => {
  it.effect('the page shows the brand, the theme switcher and the console', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(App, props)
      s.expect(HtmlLocator.role('img', { name: 'dxFeed' }))
        .toExist()
        .expect(themeButton('System'))
        .toExist()
    })
  )

  it.effect('the theme switcher marks the chosen mode', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(App, props)
      s.expect(themeButton('System'))
        .toHaveAttribute('aria-pressed', 'true')
        .click(themeButton('Dark'))
        .expectExact(SaveThemeMode)
        .resolve(SaveThemeMode, Component.noop)
        .expect(themeButton('Dark'))
        .toHaveAttribute('aria-pressed', 'true')
        .expect(themeButton('System'))
        .toHaveAttribute('aria-pressed', 'false')
    })
  )
})
