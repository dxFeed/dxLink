import { Schema } from 'effect'

import { DXLinkFeed, FeedContract, FeedDataFormat } from '@dxfeed/dxlink-api'
import type { DXLinkClient, DXLinkLogLevel, FeedEventData } from '@dxfeed/dxlink-api'

import { SortedList } from './sortedList'

/** Indexed-event flags bitmask. */
export const EVENT_FLAGS = {
  TX_PENDING: 0x01,
  REMOVE_EVENT: 0x02,
  SNAPSHOT_BEGIN: 0x04,
  SNAPSHOT_END: 0x08,
  SNAPSHOT_SNIP: 0x10,
}

export type DXLinkCandleSubscription = Readonly<{
  symbol: string
  fromTime: number
}>

const Price = Schema.Union([Schema.Finite, Schema.Literals(['NaN', 'Infinity', '-Infinity'])])
export const Candle = Schema.Struct({
  index: Schema.Finite,
  time: Schema.Finite,
  open: Price,
  high: Price,
  low: Price,
  close: Price,
  volume: Price,
})
export type Candle = typeof Candle.Type

type DXLinkCandleEvent = Candle &
  FeedEventData &
  Readonly<{
    eventType: 'Candle'
    eventSymbol: string
    eventFlags: number
  }>

type CandleListener = (candles: ReadonlyArray<Candle>) => void

const isCandleEvent = (event: FeedEventData): event is DXLinkCandleEvent =>
  event.eventType === 'Candle'

const parseEventFlags = (event: DXLinkCandleEvent) => ({
  txPending: (event.eventFlags & EVENT_FLAGS.TX_PENDING) > 0,
  shouldBeRemoved: (event.eventFlags & EVENT_FLAGS.REMOVE_EVENT) > 0,
  snapshotBegin: (event.eventFlags & EVENT_FLAGS.SNAPSHOT_BEGIN) > 0,
  snapshotEnd: (event.eventFlags & EVENT_FLAGS.SNAPSHOT_END) > 0,
  snapshotSnip: (event.eventFlags & EVENT_FLAGS.SNAPSHOT_SNIP) > 0,
})

export type DXLinkCandlesOptions = Readonly<{
  logLevel?: DXLinkLogLevel
  /** Feed qualification, forwarded to the underlying HISTORY feed. */
  feed?: string
  /** Feed space, forwarded to the underlying HISTORY feed. */
  space?: string
}>

/**
 * Candle aggregator over a HISTORY feed: configures the feed for COMPACT Candle events,
 * tracks snapshot and transaction flags, and maintains an index-sorted candle list.
 *
 * Listeners receive the complete committed series once per feed batch that changes it.
 */
export class DXLinkCandles {
  private readonly feed: DXLinkFeed<FeedContract.HISTORY>

  private symbol: string | undefined
  private isPartialSnapshot = false
  private isCompleteSnapshot = false

  private queue: Array<DXLinkCandleEvent> = []
  private readonly events = new SortedList<Candle>((a, b) => a.index - b.index)

  private readonly listeners = new Set<CandleListener>()

  constructor(client: DXLinkClient, options: DXLinkCandlesOptions = {}) {
    this.feed = new DXLinkFeed(client, FeedContract.HISTORY, options)

    // NOTE: the feed holds a protocol channel from the moment it is constructed, so a
    // constructor that cannot finish closes it rather than leaving it to its caller, who
    // never receives the instance.
    try {
      this.feed.configure({
        acceptDataFormat: FeedDataFormat.COMPACT,
        acceptEventFields: {
          Candle: [
            'eventType',
            'eventSymbol',
            'eventFlags',
            'index',
            'time',
            'open',
            'high',
            'low',
            'close',
            'volume',
          ],
        },
      })

      this.feed.addEventListener((events) => {
        const committed = events.filter(isCandleEvent).map(this.processEvent)
        if (committed.includes(true)) {
          const candles = this.events.toArray().slice()
          this.listeners.forEach((listener) => listener(candles))
        }
      })
    } catch (error) {
      this.feed.close()
      throw error
    }
  }

  getChannel = () => this.feed.getChannel()

  setSubscription = (subscription: DXLinkCandleSubscription): void => {
    this.symbol = subscription.symbol
    this.queue = []
    this.events.clear()
    this.isPartialSnapshot = false
    this.isCompleteSnapshot = false
    this.feed.clearSubscriptions()
    this.feed.addSubscriptions({ type: 'Candle', ...subscription })
  }

  addListener(listener: CandleListener): void {
    this.listeners.add(listener)
  }

  removeListener(listener: CandleListener): void {
    this.listeners.delete(listener)
  }

  close(): void {
    this.feed.close()
  }

  private processEvent = (event: DXLinkCandleEvent): boolean => {
    if (event.eventSymbol !== this.symbol) {
      return false
    }
    const eventFlags = parseEventFlags(event)
    if (eventFlags.snapshotBegin) {
      this.queue = []
      this.isPartialSnapshot = true
      this.isCompleteSnapshot = false
    }

    if (this.isPartialSnapshot && (eventFlags.snapshotEnd || eventFlags.snapshotSnip)) {
      this.isPartialSnapshot = false
      this.isCompleteSnapshot = true
    }

    this.queue.push(event)

    if (eventFlags.txPending || this.isPartialSnapshot) {
      return false
    }

    const isSnapshot = this.isCompleteSnapshot
    if (isSnapshot) {
      this.isCompleteSnapshot = false
      this.events.clear()
    }

    const queued = this.queue
    this.queue = []
    const changes = queued.map((next) => {
      if (parseEventFlags(next).shouldBeRemoved) {
        return this.events.remove(next)
      }
      const { index, time, open, high, low, close, volume } = next
      this.events.insert({ index, time, open, high, low, close, volume })

      return true
    })

    return isSnapshot || changes.includes(true)
  }
}
