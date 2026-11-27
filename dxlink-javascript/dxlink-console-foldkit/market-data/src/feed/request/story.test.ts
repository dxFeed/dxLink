import { Story } from '@effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'

import { ChannelRequestEvents } from '@dxfeed/dxlink-console-foldkit-core'

import { FeedRequest } from './component'
import { FeedRequestMessage } from './message'
import { FeedConfigCodec, toConfig } from './model'

describe('request', () => {
  it.effect('starts on the subscriptions view and trims feed parameters into the config', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(FeedRequest, {})
      assert.strictEqual(s.model.view, 'Subscriptions')
      s.send(FeedRequestMessage.PickedView({ view: 'Chart' })).send(
        FeedRequestMessage.UpdatedFeed({ value: ' delayed ' })
      )
      assert.deepStrictEqual(toConfig(s.model), { view: 'Chart', feed: 'delayed', space: '' })
    })
  )

  it.effect('opening a channel hands the console the config the form describes', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(FeedRequest, {})
      s.send(FeedRequestMessage.UpdatedSpace({ value: ' us ' }))
        .send(FeedRequestMessage.ClickedOpenChannel())
        .emitted(
          ChannelRequestEvents.RequestedOpen({
            config: FeedConfigCodec.encode({ view: 'Subscriptions', feed: '', space: 'us' }),
          })
        )
        .send(FeedRequestMessage.ClickedCancel())
        .emitted(ChannelRequestEvents.RequestedCancel())
    })
  )

  it.effect('the feed section starts collapsed and follows its toggle', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(FeedRequest, {})
      assert.isFalse(s.model.isFeedSectionOpen)
      s.send(FeedRequestMessage.ToggledFeedSection({ open: true }))
      assert.isTrue(s.model.isFeedSectionOpen)
    })
  )
})
