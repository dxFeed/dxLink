import { BrowserHost } from '@effect/ui/html'
import { Array, Effect, Layer, Option } from 'effect'

import { createAppChannels } from './channels'
import { resolveAppConsoleConfig, resolveDescriptorSettings } from './consoleConfig'
import { readInjectedConfig, readSearchConfig } from './consoleConfigSources'
import { makeApp } from './main'
import { type ThemeMode, loadThemeMode } from './theme'

/**
 * Everything the page itself can tell the console, read once at boot. This is the only place
 * that touches globals or `import.meta.env`: the console packages take resolved values as
 * data, which is what lets a host with its own answers pass them in and reach for nothing.
 *
 * The sources decide two things. Which plugins exist, and with what options, is composition
 * and is settled here; the configuration profile is the console's outside data and reaches it
 * as props.
 */
const sources = {
  injected: readInjectedConfig(window),
  search: readSearchConfig(window.location.search),
}

const channels = createAppChannels(resolveDescriptorSettings(sources))

const { App } = makeApp(channels)

const props = Effect.gen(function* () {
  const maybeThemeMode = yield* loadThemeMode
  const config = resolveAppConsoleConfig(
    sources,
    Array.map(channels, (plugin) => plugin.kind),
    window.location,
    import.meta.env.PROD
  )

  return { config, initialThemeMode: Option.getOrElse(maybeThemeMode, (): ThemeMode => 'System') }
})

/** The inspector, in development only; its module stays out of the production bundle. */
const devTools = import.meta.env.DEV
  ? Layer.unwrap(
      Effect.promise(() => import('@effect/ui-devtools')).pipe(
        Effect.map(({ DevTools }) => DevTools.layer({ position: 'BottomRight' }))
      )
    )
  : Layer.empty

const root = Option.getOrThrow(Option.fromNullishOr(document.getElementById('root')))

const Main = Layer.unwrap(
  Effect.map(props, (appProps) => BrowserHost.mount(App, appProps, root))
).pipe(Layer.provideMerge(devTools))

Layer.launch(Main).pipe(Effect.runFork)
