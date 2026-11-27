import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import { RadioGroup } from '@effect/ui-kit'
import { describe, it } from '@effect/vitest'
import { Effect } from 'effect'

import { ChannelRequestEvents } from '@dxfeed/dxlink-console-foldkit-core'

import { FeedRequest } from './component'
import { FeedConfigCodec } from './model'

const feedSection = HtmlLocator.role('button', { name: 'Feed' })

describe('request view', () => {
  it.effect('chooses the view to open and takes the optional feed parameters', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(FeedRequest, {})
      s.expect(HtmlLocator.role('radio', { name: 'Subscriptions', checked: true }))
        .toExist()
        .childEmit(RadioGroup, 'view', { _tag: 'Picked', value: 'Chart' })
        .expect(HtmlLocator.role('radio', { name: 'Candle chart', checked: true }))
        .toExist()
        .expect(HtmlLocator.role('radio', { name: 'Subscriptions', checked: false }))
        .toExist()
        .expect(feedSection)
        .toHaveAttribute('aria-expanded', 'false')
        .click(feedSection)
        .expect(feedSection)
        .toHaveAttribute('aria-expanded', 'true')
        .type(HtmlLocator.label('Feed qualification'), 'delayed')
        .expect(HtmlLocator.label('Feed qualification'))
        .toHaveValue('delayed')
        .type(HtmlLocator.label('Feed space'), 'us')
        .expect(HtmlLocator.label('Feed space'))
        .toHaveValue('us')
        .click(HtmlLocator.role('button', { name: 'Open channel' }))
        .emitted(
          ChannelRequestEvents.RequestedOpen({
            config: FeedConfigCodec.encode({ view: 'Chart', feed: 'delayed', space: 'us' }),
          })
        )
    })
  )

  it.effect('cancelling asks the console to close the dialog', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(FeedRequest, {})
      s.click(HtmlLocator.role('button', { name: 'Cancel' })).emitted(
        ChannelRequestEvents.RequestedCancel()
      )
    })
  )
})
