import { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { assert, layer } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'

import {
  type DXLinkChannel,
  type DXLinkChannelMessage,
  DXLinkChannelState,
  type DXLinkChannelStateChangeListener,
  DXLinkWebSocketClient,
} from '@dxfeed/dxlink-api'
import { DxLinkClient } from '@dxfeed/dxlink-console-effect-core'

import { DomConfigCodec } from '../codec'
import { DomChannel } from './component'

/**
 * A client with no connection behind it whose protocol channels each keep what the console
 * sent on them, so a test can tell which card a message came from.
 */
const makeClient = () => {
  const channels: Array<
    Readonly<{ symbol: unknown; sent: Array<DXLinkChannelMessage>; open: () => void }>
  > = []
  const client = new DXLinkWebSocketClient()
  client.openChannel = (service, parameters): DXLinkChannel => {
    const sent: Array<DXLinkChannelMessage> = []
    const stateListeners = new Set<DXLinkChannelStateChangeListener>()
    let state = DXLinkChannelState.REQUESTED
    channels.push({
      symbol: parameters['symbol'],
      sent,
      open: () => {
        const previous = state
        state = DXLinkChannelState.OPENED
        stateListeners.forEach((listener) => listener(state, previous))
      },
    })

    return {
      id: channels.length,
      service,
      parameters,
      send: (message) => {
        sent.push(message)
      },
      addMessageListener: () => {},
      removeMessageListener: () => {},
      getState: () => state,
      addStateChangeListener: (listener) => {
        stateListeners.add(listener)
      },
      removeStateChangeListener: (listener) => {
        stateListeners.delete(listener)
      },
      addErrorListener: () => {},
      removeErrorListener: () => {},
      close: () => {},
    }
  }

  return { client, channels }
}

const config = (symbol: string) =>
  DomConfigCodec.encode({ symbol, source: 'ntv', feed: '', space: '' })

/** Two DOM cards side by side, as the console's channels area renders them. */
const TwoCards = Html.component({
  name: 'TwoCards',
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div(
      DomChannel(h, { key: '1', props: { channelId: '1', config: config('AAPL') } }),
      DomChannel(h, { key: '2', props: { channelId: '2', config: config('MSFT') } })
    ),
})

const inCard = (channelId: string, locator: Locator.Locator) =>
  Locator.inside(HtmlLocator.role('region', { name: `DOM #${channelId}` }), locator)

const { client, channels } = makeClient()

layer(Layer.succeed(DxLinkClient, client).pipe(Layer.provideMerge(TestHost.layer())))(
  'DomChannel',
  (it) => {
    it.effect(
      'each card configures its own channel: the Command reads the card that issued it',
      () =>
        Effect.gen(function* () {
          const setup = { type: 'DOM_SETUP', acceptOrderFields: ['price', 'size'] }
          const play = yield* HtmlPlay.make(TwoCards, {})
          yield* play.click(inCard('1', HtmlLocator.role('button', { name: 'Configuration' })))
          yield* play.click(inCard('2', HtmlLocator.role('button', { name: 'Configuration' })))
          assert.deepStrictEqual(
            channels.map(({ symbol }) => symbol),
            ['AAPL', 'MSFT']
          )
          yield* Effect.sync(() => {
            channels.forEach((channel) => {
              channel.open()
              channel.sent.length = 0
            })
          })

          // The first card opened first: with one slot for both, the second would have taken it.
          yield* play.click(
            inCard('1', HtmlLocator.role('button', { name: 'Apply configuration' }))
          )
          assert.deepStrictEqual(channels[0]?.sent, [setup])
          assert.deepStrictEqual(channels[1]?.sent, [])

          yield* play.click(
            inCard('2', HtmlLocator.role('button', { name: 'Apply configuration' }))
          )
          assert.deepStrictEqual(channels[0]?.sent, [setup])
          assert.deepStrictEqual(channels[1]?.sent, [setup])
        })
    )
  }
)
