import type { Html } from 'effect/ui/html'
import { Array, Match, Option } from 'effect'

import { Kit } from '@dxfeed/dxlink-console-effect-core'

import { Validation } from '../request/model'
import { RpcChannelMessage } from './message'
import {
  type CallState,
  type MessageEntry,
  type RequestEntry,
  type RpcChannelModel,
  canDraft,
  canSend,
  isBidirectional,
  isClosed,
  isOnWire,
  needsConnection,
} from './model'

type H = Html.H<RpcChannelMessage>

/** One message as a list item: its time, an optional note on it, and its JSON. */
type ListItem = Readonly<{
  id: number
  time: string
  json: string
  maybeNote: Option.Option<string>
}>

const MessageList = (h: H, title: string, entries: ReadonlyArray<ListItem>, emptyText: string) =>
  h.div
    .attrs({ role: 'group', 'aria-label': title })
    .class('flex flex-col gap-2')
    .children(
      h.div
        .class('flex items-baseline gap-2')
        .children(
          h.h4.class('text-sm font-semibold').children(title),
          h.span
            .class(`text-xs ${Kit.MUTED_TEXT_CLASS}`)
            .children(globalThis.String(entries.length))
        ),
      Array.match(entries, {
        onEmpty: () => h.p.class(`text-sm ${Kit.MUTED_TEXT_CLASS}`).children(emptyText),
        onNonEmpty: (nonEmptyEntries) =>
          h.ul.class('flex flex-col gap-2').children(
            Array.map(nonEmptyEntries, (entry) =>
              h.li
                .key(globalThis.String(entry.id))
                .class('flex flex-col gap-1')
                .children(
                  h.span.class(`text-xs ${Kit.MUTED_TEXT_CLASS}`).children(
                    Option.match(entry.maybeNote, {
                      onNone: () => entry.time,
                      onSome: (note) => `${entry.time} · ${note}`,
                    })
                  ),
                  Kit.JsonBlock(h, entry.json)
                )
            )
          ),
      })
    )

/**
 * Send box of a bidirectional call — the only model where the client keeps talking after
 * the channel is open. Nothing can be sent once the call has completed or failed: the
 * channel is gone.
 */
const SendRequestBox = (h: H, model: RpcChannelModel) =>
  h.div.class('flex flex-col gap-2').children(
    Kit.TextArea(h, {
      id: h.id('send'),
      label: 'Send another request',
      value: model.sendJson,
      rows: 4,
      onInput: (value) => RpcChannelMessage.UpdatedSendJson({ value }),
      disabled: !canDraft(model),
    }),
    Validation.match(model.sendValidation, {
      Pending: () => null,
      Valid: () => null,
      Invalid: ({ error }) => Kit.Notice(h, error, 'Danger'),
    }),
    h.div.children(
      Kit.Button(h, {
        label: 'Send',
        onClick: RpcChannelMessage.ClickedSend(),
        variant: 'Primary',
        disabled: !canSend(model),
      })
    )
  )

/**
 * What became of a request that has not gone out on the wire. The transport sends nothing
 * until the server confirms the channel. A bidirectional call says when its requests go out,
 * so one still waiting when the call ended was never sent; any other call's opening request
 * is known to have gone out only once a response arrives.
 */
const pendingNote = (model: RpcChannelModel): string => {
  if (needsConnection(model)) {
    return isBidirectional(model)
      ? 'queued until the channel opens'
      : 'submitted, not yet confirmed sent'
  }

  return isBidirectional(model) ? 'never sent: the channel did not open' : 'not confirmed sent'
}

const requestItem =
  (model: RpcChannelModel) =>
  (entry: RequestEntry): ListItem => ({
    id: entry.id,
    time: entry.time,
    json: entry.json,
    maybeNote: isOnWire(model, entry) ? Option.none() : Option.some(pendingNote(model)),
  })

const responseItem = (entry: MessageEntry): ListItem => ({ ...entry, maybeNote: Option.none() })

const noResponseText = (callState: CallState): string =>
  Match.value(callState).pipe(
    Match.when('Completed', () => 'The server closed the channel without a response.'),
    Match.when('Failed', () => 'The call failed without a response.'),
    Match.when('Closed', () => 'The channel was closed without a response.'),
    Match.whenOr('Opening', 'Active', () => 'Waiting for the first response…'),
    Match.exhaustive
  )

/**
 * What became of the call, on a closed card: its header says only that the card is closed.
 * A call still running when the card was closed was cancelled.
 */
const OutcomeChip = (h: H, callState: CallState) =>
  Match.value(callState).pipe(
    Match.when('Completed', () => Kit.Chip(h, 'call completed', 'Neutral')),
    Match.when('Failed', () => Kit.Chip(h, 'call failed', 'Danger')),
    Match.when('Closed', () => Kit.Chip(h, 'call cancelled', 'Neutral')),
    Match.whenOr('Opening', 'Active', () => null),
    Match.exhaustive
  )

/**
 * RPC channel body — one method of a protobuf service, bound to the connection. A closed card
 * draws it as a record: what was exchanged, with no send box.
 */
export const ChannelBody = (h: H, model: RpcChannelModel) =>
  h.div.class('flex flex-col gap-4').children(
    Option.match(model.maybeConfig, {
      onNone: () => null,
      onSome: ({ modelLabel, inputTypeName, outputTypeName }) =>
        h.div
          .class('flex flex-wrap gap-1')
          .children(
            Kit.Chip(h, modelLabel, 'Neutral'),
            Kit.Chip(h, `in: ${inputTypeName}`, 'Neutral'),
            Kit.Chip(h, `out: ${outputTypeName}`, 'Neutral'),
            isClosed(model) && OutcomeChip(h, model.callState)
          ),
    }),
    isBidirectional(model) && !isClosed(model) && SendRequestBox(h, model),
    MessageList(h, 'Requests', Array.map(model.requests, requestItem(model)), 'No request yet.'),
    MessageList(
      h,
      'Received',
      Array.map(model.responses, responseItem),
      noResponseText(model.callState)
    )
  )
