import { BrowserHost } from '@effect/ui/html'
import { Array, Effect, Layer, Option } from 'effect'

import { BrowserKeyValueStore } from '@effect/platform-browser'

import { createAppChannels } from './channels'
import { resolveAppConsoleConfig, resolveDescriptorSettings } from './consoleConfig'
import { readInjectedConfig, readSearchConfig } from './consoleConfigSources'
import { makeApp } from './main'
import { type ThemeMode, loadThemeMode } from './theme'

/** The inspector, in development only; its module stays out of the production bundle. */
const devTools = import.meta.env.DEV
  ? Layer.unwrap(
      Effect.promise(() => import('@effect/ui-devtools')).pipe(
        Effect.map(({ DevTools }) => DevTools.layer({ position: 'BottomRight' }))
      )
    )
  : Layer.empty

const root = Option.getOrThrow(Option.fromNullishOr(document.getElementById('root')))

/**
 * Everything the page itself can tell the console, read once at boot. This is the only place
 * that touches globals or `import.meta.env`: the console packages take resolved values as
 * data, which is what lets a host with its own answers pass them in and reach for nothing.
 *
 * The sources decide two things. Which plugins exist, and with what options, is composition
 * and is settled here; the configuration profile is the console's outside data and reaches it
 * as props. Reading them logs what was wrong with them, so it runs as part of the launch.
 */
const Main = Layer.unwrap(
  Effect.gen(function* () {
    const sources = {
      injected: yield* readInjectedConfig(window),
      search: yield* readSearchConfig(window.location.search),
    }
    const channels = createAppChannels(resolveDescriptorSettings(sources))
    const { App } = makeApp(channels)
    const config = yield* resolveAppConsoleConfig(
      sources,
      Array.map(channels, (plugin) => plugin.kind),
      window.location,
      import.meta.env.PROD
    )
    const maybeThemeMode = yield* loadThemeMode

    return BrowserHost.mount(
      App,
      { config, initialThemeMode: Option.getOrElse(maybeThemeMode, (): ThemeMode => 'System') },
      root
    )
  })
).pipe(Layer.provide(BrowserKeyValueStore.layerLocalStorage), Layer.provideMerge(devTools))

Layer.launch(Main).pipe(Effect.runFork)
