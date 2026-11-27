import { HtmlLocator, HtmlPlay } from '@effect/ui/html/testing'
import { Locator, TestHost } from '@effect/ui/testing'
import { describe, it } from '@effect/vitest'
import { Effect } from 'effect'

import { makeConsole } from './console'
import { builtinConsoleConfig } from './domain/config'
import { echoPlugin } from './echoPlugin.fixture'

const { Console } = makeConsole([echoPlugin])

describe('Console as a Play', () => {
  it.effect('Connect mounts a session whose client reports its status, Disconnect ends it', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Console, { config: builtinConsoleConfig() })
      yield* play.expect(HtmlLocator.role('button', { name: 'Disconnect' })).toBeDisabled()
      yield* play.type(HtmlLocator.label('WebSocket URL'), 'not a url')
      yield* play.click(HtmlLocator.role('button', { name: 'Connect' }))
      yield* play.expect(Locator.text('Not connected')).toExist()
      yield* play.expect(HtmlLocator.role('button', { name: 'Disconnect' })).toBeDisabled(false)
      yield* play.expect(HtmlLocator.label('WebSocket URL')).toBeDisabled(false)
      yield* play.click(HtmlLocator.role('button', { name: 'Disconnect' }))
      yield* play.expect(HtmlLocator.role('button', { name: 'Disconnect' })).toBeDisabled()
    }).pipe(Effect.provide(TestHost.layer()))
  )
})
