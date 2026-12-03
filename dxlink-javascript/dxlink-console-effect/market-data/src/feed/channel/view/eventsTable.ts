import { Html } from 'effect/ui/html'
import { VirtualList, type VirtualListProps } from 'effect/ui/kit'
import { Array, Record, Schema } from 'effect'

import { Kit } from '@dxfeed/dxlink-console-effect-core'

import { Feed } from '../../domain'

/** The rows one event-type tab shows, and the field order the server negotiated for them. */
export const FeedEventsTableProps = Schema.Struct({
  /** The event type: the tab the table is in, and the dataset its list measures. */
  type: Schema.String,
  /** The type's rows by key, in arrival order: the very object the channel's Model holds. */
  rows: Schema.Record(Schema.String, Feed.FeedEvent),
  /** The negotiated field order for the type; empty while the server has reported none. */
  negotiated: Schema.Array(Schema.String),
})
export type FeedEventsTableProps = typeof FeedEventsTableProps.Type

/** How tall a row is taken to be until it is measured: one line of `text-xs` with `py-1`. */
const ROW_HEIGHT = 25

/** How many rows are drawn before the list knows its viewport, and on a host without mounts. */
const INITIAL_ROWS = 40

/**
 * What the table's virtual list is told: one item per row, known by its key, a dataset per
 * event type so a tab's measurements are not taken for another's, and the header row counted
 * as the first row of the table.
 */
export const eventsListProps = (type: string, keys: ReadonlyArray<string>): VirtualListProps => ({
  keys,
  itemSize: ROW_HEIGHT,
  initialCount: INITIAL_ROWS,
  dataset: type,
  firstPosition: 2,
  setSize: keys.length + 1,
})

/**
 * The rows of one event type as a table: a native table whose rows are drawn only near the
 * visible part of its scroll container, so every row is reachable however many there are.
 *
 * It is a component of its own so that it draws again only when what it shows changes — its
 * type's rows, or their negotiated fields — and not on every render of the channel, which
 * takes the events of every type ten times a second. Its columns are built here, for the one
 * type shown.
 */
export const FeedEventsTable = Html.component({
  name: 'FeedEventsTable',
  props: FeedEventsTableProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { type, rows, negotiated } = h.props
    const entries = Record.toEntries(rows)
    const keys = Array.map(entries, ([key]) => key)
    const columns = Feed.buildColumns(
      Array.map(entries, ([, event]) => event),
      negotiated
    )

    return VirtualList(h, {
      props: eventsListProps(type, keys),
      view: (list) =>
        list
          .viewport(h.div.class(`h-72 overflow-auto rounded-md border ${Kit.DIVIDER_CLASS}`))
          .children(
            list.table(h.table.class('w-full border-collapse text-left text-xs')).children(
              h.thead
                .class('sticky top-0 bg-zinc-100 dark:bg-zinc-800')
                .children(
                  h.tr
                    .attr('aria-rowindex', '1')
                    .children(
                      Array.map(columns, (column) =>
                        h.th
                          .key(column)
                          .attr('scope', 'col')
                          .class('px-2 py-1.5 font-semibold whitespace-nowrap')
                          .children(column)
                      )
                    )
                ),
              list.list(h.tbody).children(
                Array.flatMap(list.items, (index) => {
                  const entry = entries[index]
                  if (entry === undefined) {
                    return []
                  }
                  const [key, event] = entry

                  return [
                    list
                      .item({
                        element: h.tr
                          .key(key)
                          .class(
                            `border-t ${Kit.DIVIDER_CLASS} hover:bg-zinc-50 dark:hover:bg-zinc-800/50`
                          ),
                        index,
                      })
                      .children(
                        Array.map(columns, (column) =>
                          h.td
                            .key(column)
                            .class('px-2 py-1 font-mono whitespace-nowrap')
                            .children(Feed.formatCell(event[column]))
                        )
                      ),
                  ]
                })
              )
            )
          ),
    })
  },
})
