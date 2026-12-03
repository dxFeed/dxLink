import { UiSchema } from 'effect/ui'
import { Array, Option, Order, Predicate, Record, Schema, String, pipe } from 'effect'

import type {
  FeedEventFields,
  IndexedEventSubscription,
  Subscription,
  TimeSeriesSubscription,
} from '@dxfeed/dxlink-api'

export const FeedView = Schema.Literals(['Subscriptions', 'Chart'])
export type FeedView = typeof FeedView.Type

/** Config a FEED channel is opened with. */
export const FeedConfig = Schema.Struct({
  view: FeedView,
  /** Feed qualification — omitted from the protocol when empty. */
  feed: Schema.String,
  /** Feed space — omitted from the protocol when empty. */
  space: Schema.String,
})
export type FeedConfig = typeof FeedConfig.Type

/** The subscription shapes the form offers; the tags of {@link FeedSubscription}. */
export const SubscriptionKind = Schema.Literals(['Regular', 'Indexed', 'TimeSeries'])
export type SubscriptionKind = typeof SubscriptionKind.Type

/**
 * A subscription the feed was asked for. Each kind carries exactly what its protocol shape
 * has: only an indexed subscription names a source, only a time series a start time.
 */
export const FeedSubscription = UiSchema.TaggedEnum({
  Regular: { type: Schema.String, symbol: Schema.String },
  Indexed: { type: Schema.String, symbol: Schema.String, source: Schema.String },
  TimeSeries: { type: Schema.String, symbol: Schema.String, fromTime: Schema.Finite },
})
export type FeedSubscription = typeof FeedSubscription.Type

/**
 * Dedup key, mirroring the feed's own subscription key: `type[#source]:symbol`. Two indexed
 * subscriptions to one symbol from different sources are different subscriptions.
 */
export const subscriptionKey = (subscription: FeedSubscription): string =>
  FeedSubscription.match(subscription, {
    Regular: ({ type, symbol }) => `${type}:${symbol}`,
    Indexed: ({ type, symbol, source }) =>
      source === '' ? `${type}:${symbol}` : `${type}#${source}:${symbol}`,
    TimeSeries: ({ type, symbol }) => `${type}:${symbol}`,
  })

/** Human label for a subscription chip. */
export const subscriptionLabel = (subscription: FeedSubscription): string =>
  FeedSubscription.match(subscription, {
    Regular: subscriptionKey,
    Indexed: subscriptionKey,
    TimeSeries: (timeSeries) => `${subscriptionKey(timeSeries)} · from ${timeSeries.fromTime}`,
  })

export const toProtocolSubscription = (
  subscription: FeedSubscription
): Subscription | IndexedEventSubscription | TimeSeriesSubscription =>
  FeedSubscription.match(subscription, {
    Regular: ({ type, symbol }): Subscription => ({ type, symbol }),
    Indexed: ({ type, symbol, source }): IndexedEventSubscription => ({ type, symbol, source }),
    TimeSeries: ({ type, symbol, fromTime }): TimeSeriesSubscription => ({
      type,
      symbol,
      fromTime,
    }),
  })

/** One received event: a flat record of protocol fields. */
export const FeedEvent = Schema.Record(Schema.String, Schema.Unknown)
export type FeedEvent = typeof FeedEvent.Type

/** Received events grouped by event type, then keyed by row (see {@link eventKey}). */
export const EventsByType = Schema.Record(Schema.String, Schema.Record(Schema.String, FeedEvent))
export type EventsByType = typeof EventsByType.Type

/**
 * A received event as the Model holds it: plain JSON only.
 *
 * Absent fields are dropped and non-finite numbers become the names the protocol itself uses
 * for them, so a Model full of events can always be serialized.
 */
export const toFeedEvent = (event: Readonly<Record<string, unknown>>): FeedEvent =>
  pipe(
    event,
    Record.filter(Predicate.isNotUndefined),
    Record.map((value) =>
      Predicate.isNumber(value) && !Number.isFinite(value) ? globalThis.String(value) : value
    )
  )

const UNKNOWN = '(unknown)'

/**
 * Row key for a received event: the symbol, suffixed with `#source` when the event carries
 * one.
 *
 * The suffix matters. `Order`-family events are published per order source, so the same
 * symbol legitimately arrives from several sources at once (`AAPL` from `NTV` and from
 * `DEX`). Keying on the symbol alone would make those overwrite each other and show one row
 * where there should be several.
 */
export const eventKey = (event: FeedEvent): string => {
  const symbol = Predicate.isNullish(event['eventSymbol'])
    ? UNKNOWN
    : globalThis.String(event['eventSymbol'])
  const source = Predicate.isNullish(event['source']) ? '' : globalThis.String(event['source'])

  return source === '' ? symbol : `${symbol}#${source}`
}

/** Group key for a received event: its type, or the unknown bucket. */
export const eventType = (event: FeedEvent): string => {
  const type = event['eventType']

  return Predicate.isString(type) && type !== '' ? type : UNKNOWN
}

/**
 * Set `key` of a record being built, as an own property even when the key is `__proto__`,
 * which a plain assignment would take for the prototype.
 */
const setOwn = <A>(record: Record<string, A>, key: string, value: A): void => {
  if (key === '__proto__') {
    globalThis.Object.defineProperty(record, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  } else {
    record[key] = value
  }
}

/**
 * Upsert a batch: one row per {@link eventKey} within each event type, the latest winning.
 *
 * A row that is updated keeps its place, and a new row or event type comes after those
 * already there. Each event type the batch touches has its rows copied once, and the types it
 * does not touch keep their rows as they were — the same object — so the cost of a batch is
 * its size plus the rows of the types it touches, however many events it carries.
 */
export const upsertEvents = (
  events: EventsByType,
  batch: ReadonlyArray<FeedEvent>
): EventsByType => {
  if (Array.isReadonlyArrayEmpty(batch)) {
    return events
  }
  // NOTE: the copies are built in place, which is what keeps a batch linear; nothing else
  // sees them until they are returned.
  const touched = new Map<string, Record<string, FeedEvent>>()
  for (const event of batch) {
    const type = eventType(event)
    const rows =
      touched.get(type) ??
      Option.match(Record.get(events, type), {
        onNone: (): Record<string, FeedEvent> => ({}),
        onSome: (existing): Record<string, FeedEvent> => ({ ...existing }),
      })
    touched.set(type, rows)
    setOwn(rows, eventKey(event), event)
  }
  const next: Record<string, Record<string, FeedEvent>> = { ...events }
  touched.forEach((rows, type) => {
    setOwn(next, type, rows)
  })

  return next
}

/** Columns shown first when present, while the server has reported no field order. */
const PRIORITY_FIELDS = ['eventSymbol', 'eventType']

/**
 * Column order for one event type.
 *
 * Prefers the field order the server negotiated for this event type — in a protocol debug
 * console the order the protocol actually agreed on is information, not noise, so it is not
 * re-sorted. `eventSymbol` is hoisted to the front to keep the row identity leftmost. Fields
 * present on rows but absent from the negotiated list are appended alphabetically, so nothing
 * received is ever hidden.
 *
 * Without a negotiated order — before the first config arrives, or for the unknown-event
 * bucket — priority fields come first and the rest follow alphabetically.
 */
export const buildColumns = (
  rows: ReadonlyArray<FeedEvent>,
  negotiated: ReadonlyArray<string>
): ReadonlyArray<string> => {
  const keys = pipe(rows, Array.flatMap(Record.keys), Array.dedupe)

  return Array.match(negotiated, {
    onEmpty: () => [
      ...Array.filter(PRIORITY_FIELDS, (key) => Array.contains(keys, key)),
      ...pipe(
        keys,
        Array.filter((key) => !Array.contains(PRIORITY_FIELDS, key)),
        Array.sort(Order.String)
      ),
    ],
    onNonEmpty: (fields) => {
      const inOrder = [
        ...Array.filter(fields, (field) => field === 'eventSymbol'),
        ...Array.filter(fields, (field) => field !== 'eventSymbol'),
      ]

      return [
        ...inOrder,
        ...pipe(
          keys,
          Array.filter((key) => !Array.contains(inOrder, key)),
          Array.sort(Order.String)
        ),
      ]
    },
  })
}

/** One row of the accept-event-fields editor. `id` is its identity in the keyed list. */
export const EventFieldRow = Schema.Struct({
  id: Schema.Finite,
  type: Schema.String,
  fields: Schema.String,
})
export type EventFieldRow = typeof EventFieldRow.Type

const parseFields = (fields: string): ReadonlyArray<string> =>
  pipe(fields, String.split(','), Array.map(String.trim), Array.filter(String.isNonEmpty))

/**
 * Build `acceptEventFields` from the editor rows. `eventType` and `eventSymbol` always lead:
 * the console cannot place an event without them. Rows with no event type are skipped, and
 * `None` means the request carries no field list at all.
 */
export const buildAcceptEventFields = (
  rows: ReadonlyArray<EventFieldRow>
): Option.Option<FeedEventFields> => {
  const entries = pipe(
    rows,
    Array.filter((row) => row.type.trim() !== ''),
    Array.map((row): readonly [string, Array<string>] => [
      row.type.trim(),
      Array.dedupe(['eventType', 'eventSymbol', ...parseFields(row.fields)]),
    ])
  )

  return Array.isArrayNonEmpty(entries)
    ? Option.some(globalThis.Object.fromEntries(entries))
    : Option.none()
}

/** Render one cell: protocol values are shown as sent, objects as JSON. */
export const formatCell = (value: unknown): string => {
  if (Predicate.isNullish(value)) {
    return ''
  }

  return Predicate.isObject(value) ? JSON.stringify(value) : globalThis.String(value)
}
