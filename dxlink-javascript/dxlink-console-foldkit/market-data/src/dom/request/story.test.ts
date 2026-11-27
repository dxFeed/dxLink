import { Story } from '@effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { ChannelRequestEvents } from '@dxfeed/dxlink-console-foldkit-core'

import { DomConfigCodec } from '../codec'
import { DomRequest, DomRequestMessage, toConfig } from './component'

describe('request', () => {
  it.effect('starts at AAPL on the AGGREGATE source, with the Feed section collapsed', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomRequest, {})

      assert.deepStrictEqual(s.model, {
        symbol: 'AAPL',
        source: 'AGGREGATE',
        feed: '',
        space: '',
        isFeedSectionOpen: false,
      })
    })
  )

  it.effect('the config is the trimmed form, and opening emits it encoded', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomRequest, {})
      s.send(DomRequestMessage.UpdatedSymbol({ value: ' MSFT ' }))
        .send(DomRequestMessage.UpdatedSource({ value: ' ntv ' }))
        .send(DomRequestMessage.UpdatedFeed({ value: ' feed ' }))
        .send(DomRequestMessage.UpdatedSpace({ value: ' space ' }))

      const config = { symbol: 'MSFT', source: 'ntv', feed: 'feed', space: 'space' }
      assert.deepStrictEqual(toConfig(s.model), Option.some(config))

      s.send(DomRequestMessage.ClickedOpenChannel()).emitted(
        ChannelRequestEvents.RequestedOpen({ config: DomConfigCodec.encode(config) })
      )
    })
  )

  it.effect('a blank symbol cannot open a channel', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomRequest, {})
      s.send(DomRequestMessage.UpdatedSymbol({ value: '   ' }))

      assert.deepStrictEqual(toConfig(s.model), Option.none())
      s.send(DomRequestMessage.ClickedOpenChannel())
    })
  )

  it.effect('cancelling asks the console to close the dialog', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomRequest, {})
      s.send(DomRequestMessage.ClickedCancel()).emitted(ChannelRequestEvents.RequestedCancel())
    })
  )

  it.effect('the Feed section opens and collapses without touching what was typed', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomRequest, {})
      s.send(DomRequestMessage.UpdatedFeed({ value: 'delayed' })).send(
        DomRequestMessage.ToggledFeedSection({ open: true })
      )
      assert.isTrue(s.model.isFeedSectionOpen)
      assert.strictEqual(s.model.feed, 'delayed')

      s.send(DomRequestMessage.ToggledFeedSection({ open: false }))
      assert.isFalse(s.model.isFeedSectionOpen)
      assert.strictEqual(s.model.feed, 'delayed')
    })
  )
})
