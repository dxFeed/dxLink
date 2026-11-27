import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { collectWarnings } from './collectWarnings.fixture'
import {
  type AppConsoleSources,
  resolveAppConsoleConfig,
  resolveDescriptorSettings,
} from './consoleConfig'

const sources = (
  injected: AppConsoleSources['injected'] = { core: {} },
  search: AppConsoleSources['search'] = { core: {} }
): AppConsoleSources => ({ injected, search })

// The descriptor-set URL is the RPC plugin's option rather than a field of the core profile,
// but it follows the profile's precedence rules.
describe('resolveDescriptorSettings', () => {
  it('is empty when nothing supplies a URL', () => {
    assert.deepStrictEqual(resolveDescriptorSettings(sources()), { url: '', isLocked: false })
  })

  it('lets the query string override the injected config', () => {
    assert.deepStrictEqual(
      resolveDescriptorSettings(
        sources(
          { core: {}, descriptorSetUrl: '/injected' },
          { core: {}, descriptorSetUrl: '/link' }
        )
      ),
      { url: '/link', isLocked: false }
    )
  })

  it('ignores the query string once the host has pinned the URL', () => {
    assert.deepStrictEqual(
      resolveDescriptorSettings(
        sources(
          { core: {}, descriptorSetUrl: '/pinned', descriptorSetUrlLocked: true },
          { core: {}, descriptorSetUrl: '/link' }
        )
      ),
      { url: '/pinned', isLocked: true }
    )
  })

  it('cannot be pinned from the query string', () => {
    // Only the injected config may lock — a link is written by whoever opened it.
    assert.deepStrictEqual(
      resolveDescriptorSettings(
        sources({ core: {} }, { core: {}, descriptorSetUrl: '/link', descriptorSetUrlLocked: true })
      ),
      { url: '/link', isLocked: false }
    )
  })
})

describe('resolveAppConsoleConfig', () => {
  const location = { protocol: 'https:', host: 'demo.dxfeed.com', pathname: '/debug' }

  it.effect('derives the URL from the page in production and uses the relay in development', () =>
    Effect.gen(function* () {
      const production = yield* resolveAppConsoleConfig(sources(), ['feed'], location, true)
      const development = yield* resolveAppConsoleConfig(sources(), ['feed'], location, false)

      assert.strictEqual(production.wsUrl, 'wss://demo.dxfeed.com')
      assert.strictEqual(development.wsUrl, 'wss://dxlink-md-ws-dev.dxkube.com')
    })
  )

  it.effect('drops channel kinds no registered plugin provides, with a warning', () =>
    Effect.gen(function* () {
      const { value: config, warnings } = yield* collectWarnings(
        resolveAppConsoleConfig(
          sources({ core: {} }, { core: { channelKinds: ['rpc', 'custom'] } }),
          ['feed', 'rpc'],
          location,
          true
        )
      )

      assert.deepStrictEqual(config.maybeChannelKinds, Option.some(['rpc']))
      assert.deepStrictEqual(warnings, [
        'Console configuration: no channel service provides (custom); ignoring.',
      ])
    })
  )

  it.effect('ignores a channel list that names nothing registered', () =>
    Effect.gen(function* () {
      const { value: config } = yield* collectWarnings(
        resolveAppConsoleConfig(
          sources({ core: { channelKinds: ['custom'] } }),
          ['feed', 'rpc'],
          location,
          true
        )
      )

      assert.deepStrictEqual(config.maybeChannelKinds, Option.none())
    })
  )
})
