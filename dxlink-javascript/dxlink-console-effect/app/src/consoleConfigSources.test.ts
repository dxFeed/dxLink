import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'

import { MAX_KEEPALIVE_SECONDS } from '@dxfeed/dxlink-console-effect-core'

import { collectWarnings } from './collectWarnings.fixture'
import { readInjectedConfig, readSearchConfig } from './consoleConfigSources'

/** The bound core's connection form puts on a keepalive, in seconds (2^31 - 1 ms). */

describe('readSearchConfig', () => {
  it.effect('reads the three supported parameters', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* readSearchConfig('?ws=wss://host&descriptors=/proto/docs&channels=rpc,feed'),
        {
          core: { wsUrl: 'wss://host', channelKinds: ['rpc', 'feed'] },
          descriptorSetUrl: '/proto/docs',
        }
      )
    })
  )

  it.effect('ignores parameters it does not know', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* readSearchConfig('?theme=dark&token=secret'), { core: {} })
    })
  )

  it.effect('ignores empty values rather than blanking a default', () =>
    Effect.gen(function* () {
      const { value } = yield* collectWarnings(readSearchConfig('?ws=&descriptors=%20&channels='))

      assert.deepStrictEqual(value, { core: {} })
    })
  )

  it.effect('keeps every kind it is given, since only the plugins know which are real', () =>
    Effect.gen(function* () {
      // Validation happens in `resolveAppConsoleConfig`, where the registered plugin list is
      // known — with an open kind vocabulary there is no fixed list to check against here.
      const input = yield* readSearchConfig('?channels=rpc,custom')

      assert.deepStrictEqual(input.core.channelKinds, ['rpc', 'custom'])
    })
  )

  it.effect('de-duplicates repeated kinds', () =>
    Effect.gen(function* () {
      const input = yield* readSearchConfig('?channels=rpc,rpc,feed')

      assert.deepStrictEqual(input.core.channelKinds, ['rpc', 'feed'])
    })
  )

  it.effect('drops blank entries in the channel list, with a warning', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(readSearchConfig('?channels=rpc,,feed'))

      assert.deepStrictEqual(value.core.channelKinds, ['rpc', 'feed'])
      assert.strictEqual(warnings.length, 1)
    })
  )

  it.effect('does not accept keepalive timings', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* readSearchConfig('?keepalive=1&keepaliveInterval=1'), {
        core: {},
      })
    })
  )

  it.effect('cannot pin a field, whatever the link says', () =>
    Effect.gen(function* () {
      const input = yield* readSearchConfig('?locked=wsUrl')

      assert.isUndefined(input.core.locked)
    })
  )
})

describe('readInjectedConfig', () => {
  it.effect('returns nothing when the host injected nothing', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(readInjectedConfig({}))

      assert.deepStrictEqual(value, { core: {} })
      assert.deepStrictEqual(warnings, [])
    })
  )

  it.effect('reads a full profile, splitting off what belongs to the RPC plugin', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({
          __DXLINK_CONFIG__: {
            wsUrl: 'wss://gateway.example.com',
            descriptorSetUrl: '/proto/docs',
            keepalive: { interval: 10, timeout: 20, acceptTimeout: 30 },
            channelKinds: ['rpc'],
            locked: ['wsUrl', 'descriptorSetUrl'],
          },
        })
      )

      assert.deepStrictEqual(value, {
        core: {
          wsUrl: 'wss://gateway.example.com',
          keepalive: { interval: 10, timeout: 20, acceptTimeout: 30 },
          channelKinds: ['rpc'],
          locked: ['wsUrl'],
        },
        descriptorSetUrl: '/proto/docs',
        descriptorSetUrlLocked: true,
      })
      assert.deepStrictEqual(warnings, [])
    })
  )

  it.effect('trims text values', () =>
    Effect.gen(function* () {
      const input = yield* readInjectedConfig({
        __DXLINK_CONFIG__: { wsUrl: '  wss://gateway.example.com ', channelKinds: [' rpc '] },
      })

      assert.deepStrictEqual(input.core, {
        wsUrl: 'wss://gateway.example.com',
        channelKinds: ['rpc'],
      })
    })
  )

  it.effect('ignores keys it does not know', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({ __DXLINK_CONFIG__: { authToken: 'secret' } })
      )

      assert.deepStrictEqual(value, { core: {} })
      assert.deepStrictEqual(warnings, [])
    })
  )

  it.effect('warns and falls back when the whole value is not an object', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({ __DXLINK_CONFIG__: 'wss://gateway.example.com' })
      )

      assert.deepStrictEqual(value, { core: {} })
      assert.deepStrictEqual(warnings, [
        'Console configuration: `window.__DXLINK_CONFIG__` must be an object; falling back to the default.',
      ])
    })
  )

  it.effect('treats an array as not an object', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({ __DXLINK_CONFIG__: ['wss://gateway.example.com'] })
      )

      assert.deepStrictEqual(value, { core: {} })
      assert.strictEqual(warnings.length, 1)
    })
  )

  it.effect('drops a bad field and keeps the good ones', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({ __DXLINK_CONFIG__: { wsUrl: 42, descriptorSetUrl: '/proto/docs' } })
      )

      assert.deepStrictEqual(value, { core: {}, descriptorSetUrl: '/proto/docs' })
      assert.deepStrictEqual(warnings, [
        'Console configuration: `wsUrl` must be a non-empty string; falling back to the default.',
      ])
    })
  )

  it.effect('rejects keepalive timings that are not whole seconds', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({
          __DXLINK_CONFIG__: { keepalive: { interval: 1.5, timeout: -1, acceptTimeout: 30 } },
        })
      )

      assert.deepStrictEqual(value.core, { keepalive: { acceptTimeout: 30 } })
      assert.strictEqual(warnings.length, 2)
    })
  )

  it.effect('rejects a zero keepalive timing, with a warning', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({ __DXLINK_CONFIG__: { keepalive: { interval: 0, timeout: 20 } } })
      )

      assert.deepStrictEqual(value.core, { keepalive: { timeout: 20 } })
      assert.deepStrictEqual(warnings, [
        `Console configuration: \`keepalive.interval\` must be a whole number of seconds from 1 to ${MAX_KEEPALIVE_SECONDS}; falling back to the default.`,
      ])
    })
  )

  it.effect('rejects a negative keepalive timing, with a warning', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({ __DXLINK_CONFIG__: { keepalive: { acceptTimeout: -5 } } })
      )

      assert.deepStrictEqual(value, { core: {} })
      assert.deepStrictEqual(warnings, [
        `Console configuration: \`keepalive.acceptTimeout\` must be a whole number of seconds from 1 to ${MAX_KEEPALIVE_SECONDS}; falling back to the default.`,
      ])
    })
  )

  it.effect('rejects a keepalive timing longer than a browser timer can wait', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({
          __DXLINK_CONFIG__: { keepalive: { interval: 10, timeout: MAX_KEEPALIVE_SECONDS + 1 } },
        })
      )

      assert.deepStrictEqual(value.core, { keepalive: { interval: 10 } })
      assert.deepStrictEqual(warnings, [
        `Console configuration: \`keepalive.timeout\` must be a whole number of seconds from 1 to ${MAX_KEEPALIVE_SECONDS}; falling back to the default.`,
      ])
    })
  )

  it.effect('accepts keepalive timings at both ends of the range', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({
          __DXLINK_CONFIG__: {
            keepalive: { interval: 1, timeout: MAX_KEEPALIVE_SECONDS, acceptTimeout: 1 },
          },
        })
      )

      assert.deepStrictEqual(value.core, {
        keepalive: { interval: 1, timeout: MAX_KEEPALIVE_SECONDS, acceptTimeout: 1 },
      })
      assert.deepStrictEqual(warnings, [])
    })
  )

  it.effect('survives a malformed profile without throwing', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({
          __DXLINK_CONFIG__: { keepalive: 'fast', channelKinds: 'rpc', locked: 'wsUrl' },
        })
      )

      assert.deepStrictEqual(value, { core: {} })
      assert.strictEqual(warnings.length, 3)
    })
  )

  it.effect('keeps only the locks core recognises, and reports the descriptor one separately', () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* collectWarnings(
        readInjectedConfig({ __DXLINK_CONFIG__: { locked: ['wsUrl', 'authToken'] } })
      )

      assert.deepStrictEqual(value.core.locked, ['wsUrl'])
      assert.isFalse(value.descriptorSetUrlLocked)
      assert.deepStrictEqual(warnings, [
        'Console configuration: `locked` names unknown fields (authToken); falling back to the default.',
      ])
    })
  )
})
