import type { Html } from '@effect/ui/html'
import { Array, Match, Option } from 'effect'

import { Kit } from '@dxfeed/dxlink-console-effect-core'

import { Validation } from '../request/model'
import { RpcChannelMessage } from './message'
import {
  type CallState,
  type MessageEntry,
  type RpcChannelModel,
  canDraft,
  canSend,
  isBidirectional,
  isClosed,
} from './model'

type H = Html.H<RpcChannelMessage>

const MessageList = (
  h: H,
  title: string,
  entries: ReadonlyArray<MessageEntry>,
  emptyText: string
) =>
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
                  h.span.class(`text-xs ${Kit.MUTED_TEXT_CLASS}`).children(entry.time),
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

const noResponseText = (callState: CallState): string =>
  Match.value(callState).pipe(
    Match.when('Completed', () => 'The server closed the channel without a response.'),
    Match.when('Failed', () => 'The call failed without a response.'),
    Match.when('Closed', () => 'The channel was closed without a response.'),
    Match.whenOr('Opening', 'Active', () => 'Waiting for the first response…'),
    Match.exhaustive
  )

/** RPC channel body — one method of a protobuf service, bound to the connection. */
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
            Kit.Chip(h, `out: ${outputTypeName}`, 'Neutral')
          ),
    }),
    isBidirectional(model) && !isClosed(model) && SendRequestBox(h, model),
    MessageList(h, 'Sent', model.requests, 'Nothing sent yet.'),
    MessageList(h, 'Received', model.responses, noResponseText(model.callState))
  )
