import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import { describe, it } from '@effect/vitest'
import { Effect } from 'effect'

import { EchoConfigCodec, EchoRequest } from '../echoPlugin.fixture'
import { ChannelRequestEvents } from './plugin'

const openChannel = HtmlLocator.role('button', { name: 'Open channel' })

describe('Kit.RequestForm', () => {
  it.effect('"Open channel" is enabled exactly when the form can produce a config', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EchoRequest, {})
      s.expect(openChannel)
        .toBeDisabled()
        .type(HtmlLocator.label('Text'), '  ')
        .expect(openChannel)
        .toBeDisabled()
        .type(HtmlLocator.label('Text'), ' hello ')
        .expect(openChannel)
        .toBeDisabled(false)
        .click(openChannel)
        .emitted(
          ChannelRequestEvents.RequestedOpen({ config: EchoConfigCodec.encode({ text: 'hello' }) })
        )
    })
  )

  it.effect('Cancel asks the console to close the dialog', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EchoRequest, {})
      s.click(HtmlLocator.role('button', { name: 'Cancel' })).emitted(
        ChannelRequestEvents.RequestedCancel()
      )
    })
  )
})
