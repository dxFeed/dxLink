import type { Html } from '@effect/ui/html'
import { Tabs } from '@effect/ui-kit'
import { Array, Option, Record } from 'effect'

import { Kit } from '@dxfeed/dxlink-console-foldkit-core'

import {
  CANDLE_SYMBOLS_DOC_URL,
  EPOCH_MILLIS_DOC_URL,
  FEED_ORDER_SOURCES,
  ORDER_SOURCES_DOC_URL,
} from '../../../lib/orderSources'
import { EventTypes, Feed } from '../../domain'
import {
  DocLink,
  ICON_COPY,
  ICON_PAUSE,
  ICON_PLAY,
  ICON_PLUS,
  ICON_SWEEP,
  SegmentedRadioGroup,
  WithHelp,
} from '../../viewKit'
import { FeedChannelMessage } from '../message'
import type { ConfigurationForm, DataFormatChoice, SubscriptionsState } from '../model'
import { activeEventType, displayedEvents, formToSubscription, rowsOf } from '../update'

type H = Html.H<FeedChannelMessage>

/**
 * How many rows of one event type are drawn. The table is plain HTML with no virtualization,
 * so a broad subscription is cut off here; every row is still counted, kept and copied.
 */
export const MAX_RENDERED_ROWS = 500

const SUBSCRIPTION_KINDS: ReadonlyArray<Feed.SubscriptionKind> = [
  'Regular',
  'Indexed',
  'TimeSeries',
]

const SUBSCRIPTION_KIND_LABELS: Readonly<Record<Feed.SubscriptionKind, string>> = {
  Regular: 'Regular',
  Indexed: 'Indexed',
  TimeSeries: 'Time series',
}

const DATA_FORMAT_OPTIONS: ReadonlyArray<Kit.ListboxOption<DataFormatChoice>> = [
  { value: '', label: 'Server default' },
  { value: 'FULL', label: 'FULL' },
  { value: 'COMPACT', label: 'COMPACT' },
]

const TAB_CLASS =
  'shrink-0 border-b-2 border-transparent px-3 py-2 text-sm font-medium data-[active]:border-sky-600 data-[active]:font-semibold data-[active]:text-sky-700 dark:data-[active]:border-sky-400 dark:data-[active]:text-sky-300 not-data-[active]:text-zinc-600 not-data-[active]:hover:text-zinc-900 dark:not-data-[active]:text-zinc-400 dark:not-data-[active]:hover:text-zinc-100'

const DefinitionRow = (h: H, label: string, value: string) =>
  h.div
    .class('flex items-baseline justify-between gap-2 text-xs')
    .children(
      h.span.class(Kit.MUTED_TEXT_CLASS).children(label),
      h.span.class('text-right font-semibold').children(value)
    )

const EventFieldsEditor = (h: H, configuration: ConfigurationForm) =>
  h.div.class('flex flex-col gap-2').children(
    Array.map(configuration.rows, (row) =>
      h.div
        .key(globalThis.String(row.id))
        .class('flex items-end gap-2')
        .children(
          h.div.class('w-44 shrink-0').children(
            Kit.ComboboxField(h, {
              key: `row-${row.id}-type`,
              label: 'Event type',
              text: row.type,
              open: row.isTypeOpen,
              suggestions: EventTypes.EVENT_TYPES,
              onInput: (value) => FeedChannelMessage.UpdatedFieldRowType({ rowId: row.id, value }),
              onRequestedOpen: FeedChannelMessage.RequestedOpenFieldRowTypeCombobox({
                rowId: row.id,
              }),
              onRequestedClose: FeedChannelMessage.RequestedCloseFieldRowTypeCombobox({
                rowId: row.id,
              }),
            })
          ),
          h.div.class('min-w-0 grow').children(
            Kit.TextField(h, {
              id: h.id('row-fields', row.id),
              label: 'Fields (comma-separated)',
              value: row.fields,
              onInput: (value) =>
                FeedChannelMessage.UpdatedFieldRowFields({ rowId: row.id, value }),
            })
          ),
          Kit.IconButton(h, {
            label: 'Remove',
            iconPath: ICON_SWEEP,
            onClick: FeedChannelMessage.ClickedRemoveFieldRow({ rowId: row.id }),
          })
        )
    ),
    h.div.children(
      Kit.Button(h, {
        label: 'Add event type',
        iconPath: ICON_PLUS,
        variant: 'Ghost',
        size: 'Small',
        onClick: FeedChannelMessage.ClickedAddFieldRow(),
      })
    )
  )

/** Requested configuration beside the one the server actually applied. */
const ConfigurationSection = (h: H, state: SubscriptionsState) => {
  const { configuration, applied } = state
  const appliedTypes = Record.toEntries(applied.eventFields)

  return Kit.Accordion(h, {
    id: h.id('configuration'),
    title: 'Configuration',
    open: state.isConfigurationOpen,
    onToggle: (open) => FeedChannelMessage.ToggledConfiguration({ open }),
    children: [
      h.div.class('grid grid-cols-1 gap-5 md:grid-cols-2').children(
        h.div.class('flex flex-col gap-4').children(
          h.h4.class('text-sm font-semibold').children('Requested'),
          h.div.class('grid grid-cols-1 gap-4 sm:grid-cols-2').children(
            Kit.TextField(h, {
              id: h.id('aggregation-period'),
              label: 'Aggregation period, s',
              type: 'number',
              value: configuration.aggregationPeriod,
              onInput: (value) => FeedChannelMessage.UpdatedAggregationPeriod({ value }),
              helperText: '0 = none · empty = server default',
            }),
            Kit.ListboxField(h, {
              key: 'data-format',
              label: 'Data format',
              options: DATA_FORMAT_OPTIONS,
              maybeValue: Option.some(configuration.dataFormat),
              open: configuration.isDataFormatOpen,
              placeholder: 'Server default',
              helperText: 'empty = server default',
              onRequestedOpen: FeedChannelMessage.RequestedOpenDataFormatSelect(),
              onRequestedClose: FeedChannelMessage.RequestedCloseDataFormatSelect(),
              onPicked: (dataFormat) =>
                FeedChannelMessage.PickedDataFormatSelectChoice({ dataFormat }),
            })
          ),
          h.div
            .class('flex flex-col gap-2')
            .children(
              h.span.class(`text-xs ${Kit.MUTED_TEXT_CLASS}`).children('Accept event fields'),
              EventFieldsEditor(h, configuration)
            ),
          h.div.children(
            Kit.Button(h, {
              label: 'Apply configuration',
              iconPath: ICON_PLAY,
              variant: 'Primary',
              onClick: FeedChannelMessage.ClickedApplyConfiguration(),
            })
          )
        ),
        h.div.class('flex flex-col gap-4').children(
          h.h4.class('text-sm font-semibold').children('Applied by server'),
          h.div.class('flex flex-col gap-1.5').children(
            DefinitionRow(
              h,
              'Aggregation period',
              Option.match(applied.maybeAggregationPeriod, {
                onNone: () => 'default (server-defined)',
                onSome: (period) => `${period} s`,
              })
            ),
            DefinitionRow(h, 'Data format', applied.dataFormat)
          ),
          h.div.class('flex flex-col gap-1.5').children(
            h.span.class(`text-xs ${Kit.MUTED_TEXT_CLASS}`).children('Event fields'),
            Array.match(appliedTypes, {
              onEmpty: () =>
                h.p.class(`text-sm ${Kit.MUTED_TEXT_CLASS}`).children('None reported yet.'),
              onNonEmpty: (types) =>
                h.div
                  .class('flex flex-col gap-1.5')
                  .children(
                    Array.map(types, ([type, fields]) =>
                      h.div
                        .key(type)
                        .children(
                          h.span.class('text-xs font-semibold').children(type),
                          h.ul
                            .class('mt-1 flex flex-wrap gap-1')
                            .children(
                              Array.map(fields, (field) =>
                                h.li.key(field).children(Kit.Chip(h, field, 'Neutral'))
                              )
                            )
                        )
                    )
                  ),
            })
          ),
          h.p
            .class(`text-xs ${Kit.MUTED_TEXT_CLASS}`)
            .children('What the server actually applied — may differ from the request.')
        )
      ),
    ],
  })
}

const SubscriptionChip = (h: H, subscription: Feed.FeedSubscription) =>
  h.span
    .class(
      subscription._tag === 'Regular'
        ? 'inline-flex h-6 items-center gap-1 rounded-full border border-zinc-300 pr-1 pl-2.5 text-xs font-medium dark:border-zinc-700'
        : 'inline-flex h-6 items-center gap-1 rounded-full border border-sky-500 pr-1 pl-2.5 text-xs font-medium text-sky-700 dark:text-sky-300'
    )
    .children(
      Feed.subscriptionLabel(subscription),
      h.button
        .attrs({
          type: 'button',
          'aria-label': `Remove ${Feed.subscriptionLabel(subscription)}`,
        })
        .on(
          'click',
          FeedChannelMessage.ClickedRemoveSubscription({ key: Feed.subscriptionKey(subscription) })
        )
        .class(
          'inline-flex size-4 items-center justify-center rounded-full hover:bg-zinc-200 dark:hover:bg-zinc-700'
        )
        .children(Kit.Icon(h, Kit.ICON_CLOSE, 'size-3'))
    )

/** Subscription form and the active subscriptions: add, remove, clear. */
const SubscriptionSection = (h: H, state: SubscriptionsState) => {
  const { form, subscriptions } = state
  const hasExtraField = form.kind !== 'Regular'

  return h.div.class('flex flex-col gap-3').children(
    h.h4.class('text-sm font-semibold').children('Subscription'),
    // NOTE: the channel uses the AUTO contract, which accepts all three shapes.
    h.div.children(
      SegmentedRadioGroup(h, {
        key: 'subscription-kind',
        label: 'Subscription kind',
        options: SUBSCRIPTION_KINDS,
        labels: SUBSCRIPTION_KIND_LABELS,
        value: form.kind,
        onPicked: (kind) => FeedChannelMessage.PickedSubscriptionKind({ kind }),
      })
    ),
    h.form
      .on('submit', FeedChannelMessage.SubmittedSubscription())
      .class(
        hasExtraField
          ? 'grid grid-cols-1 items-start gap-3 md:grid-cols-[repeat(3,1fr)_auto]'
          : 'grid grid-cols-1 items-start gap-3 md:grid-cols-[repeat(2,1fr)_auto]'
      )
      .children(
        Kit.ComboboxField(h, {
          key: 'subscription-type',
          label: 'Event type',
          text: form.type,
          open: form.isTypeOpen,
          suggestions: EventTypes.EVENT_TYPES,
          helper: ['Event types on ', DocLink(h, EventTypes.EVENT_TYPES_DOC_URL, 'kb.dxfeed.com')],
          onInput: (value) => FeedChannelMessage.UpdatedSubscriptionType({ value }),
          onRequestedOpen: FeedChannelMessage.RequestedOpenSubscriptionTypeCombobox(),
          onRequestedClose: FeedChannelMessage.RequestedCloseSubscriptionTypeCombobox(),
        }),
        WithHelp(
          h,
          [
            Kit.TextField(h, {
              id: h.id('symbol'),
              label: 'Symbol',
              value: form.symbol,
              onInput: (value) => FeedChannelMessage.UpdatedSubscriptionSymbol({ value }),
            }),
          ],
          form.kind === 'TimeSeries'
            ? [DocLink(h, CANDLE_SYMBOLS_DOC_URL, 'Candle symbol'), ', e.g. AAPL{=d}']
            : ['Market symbol, e.g. AAPL']
        ),
        form.kind === 'Indexed'
          ? Kit.ComboboxField(h, {
              key: 'subscription-source',
              label: 'Order source',
              text: form.source,
              open: form.isSourceOpen,
              suggestions: FEED_ORDER_SOURCES,
              helper: ['Order sources on ', DocLink(h, ORDER_SOURCES_DOC_URL, 'kb.dxfeed.com')],
              onInput: (value) => FeedChannelMessage.UpdatedSubscriptionSource({ value }),
              onRequestedOpen: FeedChannelMessage.RequestedOpenSubscriptionSourceCombobox(),
              onRequestedClose: FeedChannelMessage.RequestedCloseSubscriptionSourceCombobox(),
            })
          : null,
        form.kind === 'TimeSeries'
          ? WithHelp(
              h,
              [
                Kit.TextField(h, {
                  id: h.id('from-time'),
                  label: 'From time',
                  value: form.fromTime,
                  onInput: (value) => FeedChannelMessage.UpdatedSubscriptionFromTime({ value }),
                }),
              ],
              [DocLink(h, EPOCH_MILLIS_DOC_URL, 'Unix ms'), ', or 0 for full history']
            )
          : null,
        h.div.class('md:pt-5').children(
          Kit.Button(h, {
            label: 'Add',
            type: 'submit',
            iconPath: ICON_PLUS,
            variant: 'Primary',
            disabled: Option.isNone(formToSubscription(form)),
          })
        )
      ),
    h.div.class('mt-1 flex items-center justify-between gap-2').children(
      h.span
        .class(`text-xs ${Kit.MUTED_TEXT_CLASS}`)
        .children(`Active subscriptions (${subscriptions.length})`),
      Kit.Button(h, {
        label: 'Clear all',
        iconPath: ICON_SWEEP,
        variant: 'Ghost',
        size: 'Small',
        disabled: Array.isReadonlyArrayEmpty(subscriptions),
        onClick: FeedChannelMessage.ClickedClearSubscriptions(),
      })
    ),
    Array.match(subscriptions, {
      onEmpty: () =>
        h.p.class(`text-sm ${Kit.MUTED_TEXT_CLASS}`).children('No active subscriptions.'),
      onNonEmpty: (active) =>
        h.ul
          .class('flex flex-wrap gap-1')
          .children(
            Array.map(active, (subscription) =>
              h.li
                .key(Feed.subscriptionKey(subscription))
                .children(SubscriptionChip(h, subscription))
            )
          ),
    })
  )
}

const EventsTableView = (
  h: H,
  rows: ReadonlyArray<Readonly<{ key: string; event: Feed.FeedEvent }>>,
  columns: ReadonlyArray<string>
) =>
  h.table.class('w-full border-collapse text-left text-xs').children(
    h.thead
      .class('sticky top-0 bg-zinc-100 dark:bg-zinc-800')
      .children(
        h.tr.children(
          Array.map(columns, (column) =>
            h.th
              .key(column)
              .attr('scope', 'col')
              .class('px-2 py-1.5 font-semibold whitespace-nowrap')
              .children(column)
          )
        )
      ),
    h.tbody.children(
      Array.map(rows, ({ key, event }) =>
        h.tr
          .key(key)
          .class(`border-t ${Kit.DIVIDER_CLASS} hover:bg-zinc-50 dark:hover:bg-zinc-800/50`)
          .children(
            Array.map(columns, (column) =>
              h.td
                .key(column)
                .class('px-2 py-1 font-mono whitespace-nowrap')
                .children(Feed.formatCell(event[column]))
            )
          )
      )
    )
  )

/** Received events: one tab per event type, one row per symbol and source. */
export const EventsSection = (h: H, state: SubscriptionsState) => {
  const events = displayedEvents(state)
  const isPaused = state.table._tag === 'Paused'

  const pauseButton = Kit.IconButton(h, {
    label: isPaused ? 'Resume' : 'Pause',
    iconPath: isPaused ? ICON_PLAY : ICON_PAUSE,
    onClick: FeedChannelMessage.ClickedTogglePause(),
  })

  return Option.match(activeEventType(state), {
    onNone: () =>
      h.div.class('flex flex-col gap-1').children(
        h.h4.class('text-sm font-semibold').children('Events'),
        // NOTE: a paused table with nothing to show still offers Resume: events received
        // while it is paused stay out of sight, so without it the table could not leave
        // the pause.
        isPaused
          ? h.div
              .class('flex items-center justify-between gap-2')
              .children(
                h.p
                  .class(`text-sm ${Kit.MUTED_TEXT_CLASS}`)
                  .children('Paused. Events received meanwhile are shown when the table resumes.'),
                pauseButton
              )
          : h.p
              .class(`text-sm ${Kit.MUTED_TEXT_CLASS}`)
              .children('No events received yet. Add a subscription to start receiving data.')
      ),
    onSome: (active) => {
      const types = Record.keys(events)
      const rows = rowsOf(events, active)
      const columns = Feed.buildColumns(
        Array.map(rows, (row) => row.event),
        Option.getOrElse(Record.get(state.applied.eventFields, active), () => [])
      )

      return Tabs(h, {
        props: {
          value: active,
          tabs: Array.map(types, (value) => ({ value })),
          activateOnFocus: true,
        },
        onEmit: {
          Selected: ({ value }) => FeedChannelMessage.SelectedEventTypeTab({ type: value }),
        },
        view: (tabs) =>
          tabs.root(h.div.class('flex flex-col gap-2')).children(
            h.div.class('flex items-center justify-between gap-2').children(
              tabs
                .list(
                  h.div
                    .attr('aria-label', 'Event types')
                    .class('flex min-w-0 grow gap-1 overflow-x-auto')
                )
                .children(
                  Array.map(types, (type) =>
                    tabs
                      .tab({ element: h.button.key(type).class(TAB_CLASS), value: type })
                      .children(`${type} (${rowsOf(events, type).length})`)
                  )
                ),
              h.div.class('flex shrink-0 gap-1').children(
                pauseButton,
                Kit.IconButton(h, {
                  label: 'Clear',
                  iconPath: ICON_SWEEP,
                  onClick: FeedChannelMessage.ClickedClearEvents(),
                }),
                Kit.IconButton(h, {
                  label: 'Copy as JSON',
                  iconPath: ICON_COPY,
                  onClick: FeedChannelMessage.ClickedCopyEvents(),
                })
              )
            ),
            tabs
              .panel({
                element: h.div.class(`h-72 overflow-auto rounded-md border ${Kit.DIVIDER_CLASS}`),
                value: active,
              })
              ?.children(EventsTableView(h, Array.take(rows, MAX_RENDERED_ROWS), columns)),
            rows.length > MAX_RENDERED_ROWS
              ? h.p
                  .class(`text-xs ${Kit.MUTED_TEXT_CLASS}`)
                  .children(
                    `Showing the first ${MAX_RENDERED_ROWS} of ${rows.length} rows; Copy as JSON includes all of them.`
                  )
              : null
          ),
      })
    },
  })
}

const Divider = (h: H) => h.hr.class(Kit.DIVIDER_CLASS)

export const SubscriptionsView = (h: H, state: SubscriptionsState) =>
  h.div
    .class('flex flex-col gap-4')
    .children(
      ConfigurationSection(h, state),
      Divider(h),
      SubscriptionSection(h, state),
      Divider(h),
      EventsSection(h, state)
    )
