import { expect, test, vi } from 'vitest'

import {
  DXLinkFeed,
  DXLinkWebSocketClient,
  FeedContract,
  type FeedEventData,
} from '@dxfeed/dxlink-api'

import { DXLinkCandles, EVENT_FLAGS } from './candles'

const { addEventListener } = vi.hoisted(() => ({
  addEventListener: vi.fn<(listener: (events: Array<FeedEventData>) => void) => void>(),
}))
vi.mock('@dxfeed/dxlink-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dxfeed/dxlink-api')>()),
  DXLinkFeed: class {
    addEventListener = addEventListener
    configure() {}
    clearSubscriptions() {}
    addSubscriptions() {}
    close() {}
  },
}))

test('committed series survive later removals, empty snapshots and subscription changes', () => {
  const candles = new DXLinkCandles(
    new DXLinkFeed(new DXLinkWebSocketClient(), FeedContract.HISTORY)
  )
  const publish = vi.fn()
  candles.addListener(publish)
  candles.setSubscription({ symbol: 'A', fromTime: 0 })
  const deliver = addEventListener.mock.lastCall?.[0]
  expect(deliver).toBeDefined()
  const candle = (index: number, eventFlags: number, eventSymbol = 'A') => ({
    eventType: 'Candle',
    eventSymbol,
    eventFlags,
    index,
    time: index,
    open: 1,
    high: 2,
    low: 1,
    close: 2,
    volume: 0,
  })
  deliver?.([candle(1, EVENT_FLAGS.SNAPSHOT_BEGIN)])
  expect(publish).not.toHaveBeenCalled()
  deliver?.([candle(2, EVENT_FLAGS.SNAPSHOT_END)])
  deliver?.([candle(2, EVENT_FLAGS.REMOVE_EVENT)])
  deliver?.([
    candle(0, EVENT_FLAGS.SNAPSHOT_BEGIN | EVENT_FLAGS.SNAPSHOT_END | EVENT_FLAGS.REMOVE_EVENT),
  ])
  candles.setSubscription({ symbol: 'B', fromTime: 0 })
  deliver?.([candle(9, 0), candle(7, 0, 'B')])
  expect(publish.mock.calls).toEqual([
    [[expect.objectContaining({ index: 1 }), expect.objectContaining({ index: 2 })]],
    [[expect.objectContaining({ index: 1 })]],
    [[]],
    [[expect.objectContaining({ index: 7 })]],
  ])
  candles.close()
})
