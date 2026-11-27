import type { Html } from '@effect/ui/html'
import { Array, Option } from 'effect'

import { Kit, formatLocalTime } from '@dxfeed/dxlink-console-foldkit-core'

import { type Book, type Config, Ladder } from '../domain'
import { DomChannelMessage } from './message'
import { type DomChannelModel, Lifecycle, type Opened } from './model'

type H = Html.H<DomChannelMessage>

const HEAD_CELL_CLASS = `border-b px-3 py-2 text-right text-xs font-medium ${Kit.DIVIDER_CLASS}`

const BODY_CELL_CLASS = `border-b px-3 py-1.5 text-right tabular-nums ${Kit.DIVIDER_CLASS}`

const BID_CLASS = 'font-semibold text-emerald-600 dark:text-emerald-400'

const ASK_CLASS = 'font-semibold text-red-600 dark:text-red-400'

const SizeCell = (h: H, level: Ladder.LadderLevel) =>
  h.td
    .class(BODY_CELL_CLASS)
    .children(Option.match(level.maybeSize, { onNone: () => '—', onSome: Ladder.formatNumber }))

const PriceCell = (h: H, level: Ladder.LadderLevel, sideClass: string) =>
  h.td.class(`${BODY_CELL_CLASS} ${sideClass}`).children(Ladder.formatNumber(level.price))

/** One side of the book as the ladder lays it out. */
type LadderSide = Readonly<{
  caption: string
  priceHeader: string
  sizeHeader: string
  priceClass: string
  /** Where the price column stands: `Last` on the bid side and `First` on the ask side. */
  pricePosition: 'First' | 'Last'
  levels: ReadonlyArray<Ladder.LadderLevel>
}>

/**
 * One side of the book as a table of its own, a row per price level and best level first.
 *
 * A row is keyed by its level, so a level keeps its row while its size changes and while
 * other levels enter or leave the book.
 */
const SideTable = (h: H, side: LadderSide) => {
  const priceHead = h.th
    .attr('scope', 'col')
    .class(`${HEAD_CELL_CLASS} font-bold ${side.priceClass}`)
    .children(side.priceHeader)
  const sizeHead = h.th.attr('scope', 'col').class(HEAD_CELL_CLASS).children(side.sizeHeader)

  return h.table.class('w-full table-fixed border-collapse self-start text-sm').children(
    h.caption.class('sr-only').children(side.caption),
    h.thead.children(
      h.tr.children(side.pricePosition === 'First' ? [priceHead, sizeHead] : [sizeHead, priceHead])
    ),
    h.tbody.children(
      Array.map(side.levels, (level) => {
        const price = PriceCell(h, level, side.priceClass)
        const size = SizeCell(h, level)

        return h.tr
          .key(level.key)
          .children(side.pricePosition === 'First' ? [price, size] : [size, price])
      })
    )
  )
}

/**
 * The ladder: the bids and the asks as two tables side by side, each with its best level on
 * top. It is mirrored around the spread — sizes outside, prices meeting in the middle — so the
 * columns read `Bid size | Bid | Ask | Ask size`, and equal row heights put the bid and the
 * ask of the same rank on one line.
 */
const LadderView = (h: H, snapshot: Book.DomSnapshot) =>
  Array.isReadonlyArrayEmpty(snapshot.bids) && Array.isReadonlyArrayEmpty(snapshot.asks)
    ? h.p.class(`text-sm ${Kit.MUTED_TEXT_CLASS}`).children('Empty book.')
    : h.div.class('overflow-x-auto').children(
        h.div.class('grid min-w-80 grid-cols-2').children(
          SideTable(h, {
            caption: 'Bids',
            priceHeader: 'Bid',
            sizeHeader: 'Bid size',
            priceClass: BID_CLASS,
            pricePosition: 'Last',
            levels: Ladder.toBidLevels(snapshot.bids),
          }),
          SideTable(h, {
            caption: 'Asks',
            priceHeader: 'Ask',
            sizeHeader: 'Ask size',
            priceClass: ASK_CLASS,
            pricePosition: 'First',
            levels: Ladder.toAskLevels(snapshot.asks),
          })
        )
      )

const DefinitionRow = (h: H, label: string, value: string) =>
  h.div
    .class('flex items-baseline justify-between gap-2 text-xs')
    .children(
      h.dt.class(Kit.MUTED_TEXT_CLASS).children(label),
      h.dd.class('text-right font-semibold').children(value)
    )

const AppliedConfiguration = (h: H, applied: Config.AppliedConfig) =>
  h.div.class('flex flex-col gap-3').children(
    h.h4.class('text-sm font-semibold').children('Applied by server'),
    h.dl.class('flex flex-col gap-1.5').children(
      DefinitionRow(
        h,
        'Aggregation period',
        Option.match(applied.maybeAggregationPeriod, {
          onNone: () => 'default (server-defined)',
          onSome: (period) => `${period} s`,
        })
      ),
      DefinitionRow(
        h,
        'Depth limit',
        Option.match(applied.maybeDepthLimit, { onNone: () => '—', onSome: globalThis.String })
      ),
      DefinitionRow(h, 'Data format', applied.dataFormat)
    ),
    h.div.children(
      h.span.class(`text-xs ${Kit.MUTED_TEXT_CLASS}`).children('Order fields'),
      h.ul
        .class('mt-1 flex flex-wrap gap-1')
        .children(
          Array.map(applied.orderFields, (field) =>
            h.li.key(field).children(Kit.Chip(h, field, 'Neutral'))
          )
        )
    )
  )

const RequestedConfiguration = (h: H, opened: Opened) =>
  h.div.class('flex flex-col gap-4').children(
    h.h4.class('text-sm font-semibold').children('Requested'),
    h.div.class('grid grid-cols-1 gap-4 sm:grid-cols-2').children(
      Kit.TextField(h, {
        id: h.id('aggregation-period'),
        label: 'Aggregation period, s',
        type: 'number',
        value: opened.acceptForm.aggregationPeriod,
        onInput: (value) => DomChannelMessage.UpdatedAcceptAggregationPeriod({ value }),
        helperText: '0 = none · empty = server default',
      }),
      Kit.TextField(h, {
        id: h.id('depth-limit'),
        label: 'Depth limit',
        type: 'number',
        value: opened.acceptForm.depthLimit,
        onInput: (value) => DomChannelMessage.UpdatedAcceptDepthLimit({ value }),
        helperText: '0 = no limit · empty = server default',
      })
    ),
    Kit.TextField(h, {
      id: h.id('order-fields'),
      label: 'Accept order fields (comma-separated)',
      value: opened.acceptForm.orderFields,
      onInput: (value) => DomChannelMessage.UpdatedAcceptOrderFields({ value }),
      helperText:
        'Empty = server default. The server may return fewer fields, or different ones — compare with Order fields under “Applied by server”.',
    }),
    h.div.children(
      Kit.Button(h, {
        label: 'Apply configuration',
        variant: 'Primary',
        onClick: DomChannelMessage.ClickedApplyConfiguration(),
      })
    )
  )

const Configuration = (h: H, opened: Opened) =>
  Kit.Accordion(h, {
    id: h.id('configuration'),
    title: 'Configuration',
    open: opened.isConfigurationOpen,
    onToggle: (open) => DomChannelMessage.ToggledConfiguration({ open }),
    children: [
      h.div
        .class('grid grid-cols-1 gap-5 md:grid-cols-2')
        .children(RequestedConfiguration(h, opened), AppliedConfiguration(h, opened.applied)),
    ],
  })

const OrderBook = (h: H, maybeSnapshot: Option.Option<Book.DomSnapshot>) =>
  h.div.children(
    h.div.class('mb-2 flex items-baseline justify-between gap-2').children(
      h.h4.class('text-sm font-semibold').children('Order book'),
      Option.match(maybeSnapshot, {
        onNone: () => null,
        onSome: (snapshot) =>
          h.span
            .class(`text-xs ${Kit.MUTED_TEXT_CLASS}`)
            .children(`Last update ${formatLocalTime(snapshot.time)}`),
      })
    ),
    Option.match(maybeSnapshot, {
      onNone: () =>
        h.p.class(`text-sm ${Kit.MUTED_TEXT_CLASS}`).children('Waiting for the first snapshot…'),
      onSome: (snapshot) => LadderView(h, snapshot),
    })
  )

const OpenedView = (h: H, opened: Opened) =>
  h.div
    .class('flex flex-col gap-4')
    .children(Configuration(h, opened), OrderBook(h, opened.maybeSnapshot))

/**
 * The body of a DOM channel's card. The configuration form and the order book exist only
 * for an opened channel; every other state of the channel is a line saying which it is.
 */
export const DomChannelBody = (h: H, model: DomChannelModel) =>
  Lifecycle.match(model.lifecycle, {
    Opening: () => Kit.Notice(h, 'Opening the channel…', 'Neutral'),
    Opened: (opened) => OpenedView(h, opened),
    FailedToOpen: () =>
      Kit.Notice(h, 'The channel could not be opened. See the errors of this channel.', 'Danger'),
    Closed: ({ maybeSnapshot }) =>
      h.div.children(
        Kit.Notice(h, 'The channel is closed.', 'Neutral'),
        Option.isSome(maybeSnapshot) ? OrderBook(h, maybeSnapshot) : null
      ),
  })
