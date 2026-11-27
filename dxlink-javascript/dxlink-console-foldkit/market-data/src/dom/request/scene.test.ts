import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import { describe, it } from '@effect/vitest'
import { Effect } from 'effect'

import { ChannelRequestEvents } from '@dxfeed/dxlink-console-foldkit-core'

import { DomConfigCodec } from '../codec'
import { DomRequest } from './component'

const symbol = HtmlLocator.label('Symbol *')
const sources = HtmlLocator.label('Sources')
const feed = HtmlLocator.label('Feed qualification')
const space = HtmlLocator.label('Feed space')
const feedSection = HtmlLocator.role('button', { name: 'Feed' })
const openChannel = HtmlLocator.role('button', { name: 'Open channel' })

describe('request', () => {
  it.effect(
    'the form starts at AAPL on the AGGREGATE source, with the feed left to the server',
    () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DomRequest, {})
        s.expect(symbol)
          .toHaveValue('AAPL')
          .expect(sources)
          .toHaveValue('AGGREGATE')
          .expect(HtmlLocator.role('link', { name: 'kb.dxfeed.com' }))
          .toExist()
          .expect(feedSection)
          .toHaveAttribute('aria-expanded', 'false')
          .click(feedSection)
          .expect(feedSection)
          .toHaveAttribute('aria-expanded', 'true')
          .expect(feed)
          .toHaveValue('')
          .expect(space)
          .toHaveValue('')
      })
  )

  it.effect('every field takes what is typed, a blank symbol included', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomRequest, {})
      s.type(symbol, '')
        .type(sources, 'ntv, glbx')
        .click(feedSection)
        .type(feed, 'delayed')
        .type(space, 'us')
        .expect(symbol)
        .toHaveValue('')
        .expect(symbol)
        .toBeDisabled(false)
        .expect(sources)
        .toHaveValue('ntv, glbx')
        .expect(feed)
        .toHaveValue('delayed')
        .expect(space)
        .toHaveValue('us')
    })
  )

  it.effect('collapsing the Feed section keeps what was typed in it', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomRequest, {})
      s.click(feedSection)
        .type(feed, 'delayed')
        .click(feedSection)
        .expect(feedSection)
        .toHaveAttribute('aria-expanded', 'false')
        .click(feedSection)
        .expect(feed)
        .toHaveValue('delayed')
    })
  )

  it.effect('a fresh form can open a channel, with the config it shows', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomRequest, {})
      s.expect(openChannel)
        .toBeDisabled(false)
        .click(openChannel)
        .emitted(
          ChannelRequestEvents.RequestedOpen({
            config: DomConfigCodec.encode({
              symbol: 'AAPL',
              source: 'AGGREGATE',
              feed: '',
              space: '',
            }),
          })
        )
    })
  )

  it.effect('a blank symbol disables Open channel', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(DomRequest, {})
      s.type(symbol, '  ').expect(openChannel).toBeDisabled()
    })
  )
})
