import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { Array, Option, Record, pipe } from 'effect'

import type { ChannelCard as ChannelCardState } from '../channel/card'
import type { ChannelSummary } from '../channel/plugin'
import { ErrorCenter } from './errorCenter'
import {
  Button,
  CARD_CLASS,
  Chip,
  DIVIDER_CLASS,
  ICON_CHEVRON_DOWN,
  ICON_CLOSE,
  Icon,
  IconButton,
  MUTED_TEXT_CLASS,
} from './style'

/** "DOM #3": a card's title, from its plugin's label and its own sequential id. */
export const channelTitle = (label: string, channelId: string): string => `${label} #${channelId}`

const IconTile = <M>(h: Html.H<M>, iconPath: string, muted: boolean) =>
  h.span
    .class(
      muted
        ? 'flex size-9 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-600'
        : 'flex size-9 shrink-0 items-center justify-center rounded-lg bg-zinc-200 text-zinc-900 dark:bg-zinc-700 dark:text-zinc-100'
    )
    .children(Icon(h, iconPath, 'size-5'))

const Heading = <M>(h: Html.H<M>, title: string, subheader: string, muted: boolean) =>
  h.div
    .class('min-w-0 grow')
    .children(
      h.h3.class('font-bold', muted && MUTED_TEXT_CLASS).children(title),
      subheader !== '' && h.p.class(`truncate text-sm ${MUTED_TEXT_CLASS}`).children(subheader)
    )

export type ChannelCardOptions<M, C> = Readonly<{
  /** The card's own id, `props.channelId` of the Channel component. */
  channelId: string
  /** The plugin's label: the card's title is `label #channelId`. */
  label: string
  iconPath: string
  /** The card's state in the Channel's Model. */
  card: ChannelCardState
  summary: ChannelSummary
  onToggle: M
  onClose: M
  onClearErrors: M
  onRequestedOpenErrors: M
  onRequestedCloseErrors: M
  /**
   * The body of the card, drawn for an open card and for a closed one alike.
   *
   * For a closed card (`card._tag === 'Closed'`) pass a read-only record of what the channel
   * received — its rows, its last snapshot, its log — and no control that acts on the channel:
   * nothing that sends, subscribes or configures, since the channel is gone. Pass `null` when
   * there is nothing worth keeping; the parameters and errors are still shown.
   */
  children: C
}>

/**
 * The card a channel sits in, drawn by the plugin's Channel component: a header with the
 * icon, the title, the protocol channel id, the error list, the status chip and the collapse
 * and close buttons; the parameters the channel was opened with; then the channel's body.
 *
 * Closing does not remove the card: it stays as a read-only record marked "closed", with its
 * parameters, its error list (which can still be read and cleared), its body and the collapse
 * button, but no close button. A collapsed card keeps its body in the page, hidden, so
 * anything a channel draws imperatively — a chart — survives being collapsed.
 */
export const ChannelCard = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: ChannelCardOptions<M, C>
) => {
  const summary = options.summary
  const subheader = pipe(
    [
      Option.liftPredicate(summary.subtitle, (subtitle) => subtitle !== ''),
      Option.map(summary.maybeChannelId, (channelId) => `channel #${channelId}`),
    ],
    Array.getSomes,
    Array.join(' · ')
  )
  const title = channelTitle(options.label, options.channelId)
  const isClosed = options.card._tag === 'Closed'
  const isExpanded = options.card.isExpanded
  const parameters = Record.toEntries(summary.parameters)

  return h.section
    .attr('aria-label', title)
    .class(CARD_CLASS)
    .children(
      h.header.class('flex items-center gap-3 p-4').children(
        IconTile(h, options.iconPath, isClosed),
        Heading(h, title, subheader, isClosed),
        h.div.class('flex items-center gap-1').children(
          ErrorCenter(h, {
            errors: summary.errors,
            open: options.card.isErrorListOpen,
            onRequestedOpen: options.onRequestedOpenErrors,
            onRequestedClose: options.onRequestedCloseErrors,
            onClear: options.onClearErrors,
            scope: 'Channel',
            size: 'Small',
          }),
          isClosed
            ? Chip(h, 'closed', 'Neutral')
            : Option.match(summary.maybeStatus, {
                onNone: () => null,
                onSome: (status) => Chip(h, status.label, status.tone),
              }),
          IconButton(h, {
            label: isExpanded ? 'Collapse' : 'Expand',
            iconPath: ICON_CHEVRON_DOWN,
            iconClass: isExpanded
              ? 'size-5 rotate-180 transition-transform'
              : 'size-5 transition-transform',
            onClick: options.onToggle,
          }),
          !isClosed &&
            IconButton(h, {
              label: 'Close channel',
              iconPath: ICON_CLOSE,
              onClick: options.onClose,
            })
        )
      ),
      h.div.class('px-4 pb-4', !isExpanded && 'hidden').children(
        Array.match(parameters, {
          onEmpty: () => null,
          onNonEmpty: (entries) =>
            h.ul.class('mb-4 flex flex-wrap gap-1').children(
              Array.map(entries, ([key, text]) =>
                h.li
                  .key(key)
                  .class('max-w-full')
                  .children(Chip(h, `${key}: ${text}`, 'Neutral'))
              )
            ),
        }),
        options.children
      )
    )
}

/**
 * The card the console shows in place of a channel that failed: its Channel component is
 * down, and the cause is in the connection's error log.
 */
export const FailedChannelCard = <M>(
  h: Html.H<M>,
  options: Readonly<{ channelId: string; label: string; iconPath: string }>
) => {
  const title = channelTitle(options.label, options.channelId)

  return h.section
    .attr('aria-label', title)
    .class(CARD_CLASS)
    .children(
      h.header
        .class('flex items-center gap-3 p-4')
        .children(
          IconTile(h, options.iconPath, true),
          Heading(h, title, 'This channel failed; see the connection errors.', true),
          Chip(h, 'failed', 'Danger')
        )
    )
}

/**
 * The layout of a plugin's Request form in the request dialog: the form, scrolling when it is
 * tall, then Cancel and "Open channel".
 *
 * `onOpen` is the message of "Open channel", `None` while the form cannot produce a config,
 * which disables the button. The Request answers it by emitting `RequestedOpen`, and answers
 * `onCancel` by emitting `RequestedCancel`.
 */
export const RequestForm = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: Readonly<{
    onOpen: Option.Option<M>
    onCancel: M
    children: C
  }>
) =>
  h.div.class('flex min-h-0 grow flex-col').children(
    h.div
      .class(`grow overflow-y-auto border-y px-6 py-4 ${DIVIDER_CLASS}`)
      .children(options.children),
    h.div.class('flex justify-end gap-2 px-6 py-4').children(
      Button(h, { label: 'Cancel', onClick: options.onCancel, variant: 'Ghost' }),
      Option.match(options.onOpen, {
        onNone: () => Button(h, { label: 'Open channel', variant: 'Primary', disabled: true }),
        onSome: (onOpen) =>
          Button(h, { label: 'Open channel', variant: 'Primary', onClick: onOpen }),
      })
    )
  )
