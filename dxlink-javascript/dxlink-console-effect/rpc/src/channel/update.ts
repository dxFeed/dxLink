import { UiStruct } from '@effect/ui'
import { Array, Match, Option, pipe } from 'effect'

import {
  type ChannelStatus,
  type ChannelSummary,
  type ReportedError,
  closeChannelCard,
  prependError,
} from '@dxfeed/dxlink-console-effect-core'

import { Validation } from '../request/model'
import { MAX_MESSAGES, type MessageEntry, type RpcChannelModel, type StampedJson } from './model'

/** Prepend messages, given oldest first, keeping the most recent {@link MAX_MESSAGES}. */
const prependEntries = (
  entries: ReadonlyArray<MessageEntry>,
  stamped: ReadonlyArray<StampedJson>,
  nextEntryId: number
): ReadonlyArray<MessageEntry> =>
  pipe(
    stamped,
    Array.map(({ time, json }, index) => ({
      id: nextEntryId + index,
      time,
      json,
    })),
    Array.reverse,
    Array.appendAll(entries),
    Array.take(MAX_MESSAGES)
  )

export const recordRequest = (model: RpcChannelModel, sent: StampedJson): RpcChannelModel =>
  UiStruct.evolve(model, {
    requests: (requests) => prependEntries(requests, [sent], model.nextEntryId),
    nextEntryId: (nextEntryId) => nextEntryId + 1,
  })

export const recordResponses = (
  model: RpcChannelModel,
  responses: ReadonlyArray<StampedJson>
): RpcChannelModel =>
  UiStruct.evolve(model, {
    responses: (entries) => prependEntries(entries, responses, model.nextEntryId),
    nextEntryId: (nextEntryId) => nextEntryId + responses.length,
  })

export const fail = (model: RpcChannelModel, error: ReportedError): RpcChannelModel =>
  UiStruct.evolve(model, {
    errorLog: (errorLog) => prependError(errorLog, error),
    callState: 'Failed',
  })

/** The call reported that it opened: record the request it opened with. */
export const open = (model: RpcChannelModel, sent: StampedJson): RpcChannelModel =>
  UiStruct.evolve(recordRequest(model, sent), {
    callState: (callState) => (callState === 'Opening' ? 'Active' : callState),
  })

/**
 * The call ended. A failed call stays failed: the Observable never completes after an
 * error, but a late event must not paper over it either.
 */
export const end = (model: RpcChannelModel): RpcChannelModel =>
  UiStruct.evolve(model, {
    callState: (callState) =>
      callState === 'Opening' || callState === 'Active' ? 'Completed' : callState,
  })

/** Record a verdict on the next request, when it is about the text the box holds now. */
export const withSendVerdict = (
  model: RpcChannelModel,
  json: string,
  maybeError: Option.Option<string>
): RpcChannelModel =>
  json === model.sendJson
    ? UiStruct.evolve(model, {
        sendValidation: Option.match(maybeError, {
          onNone: () => Validation.Valid(),
          onSome: (error) => Validation.Invalid({ error }),
        }),
      })
    : model

/**
 * The channel once the user closed its card: nothing can be sent and nothing the call
 * reports is shown. Unlisting its live side releases the call.
 */
export const close = (model: RpcChannelModel): RpcChannelModel =>
  UiStruct.evolve(model, { callState: 'Closed', card: closeChannelCard })

const statusOf = (model: RpcChannelModel): ChannelStatus =>
  Match.value(model.callState).pipe(
    Match.withReturnType<ChannelStatus>(),
    Match.when('Failed', () => ({ label: 'failed', tone: 'Danger' })),
    Match.when('Completed', () => ({ label: 'completed', tone: 'Neutral' })),
    Match.when('Closed', () => ({ label: 'closed', tone: 'Neutral' })),
    Match.whenOr('Opening', 'Active', () =>
      Array.isReadonlyArrayEmpty(model.responses)
        ? { label: 'waiting', tone: 'Warning' }
        : { label: 'streaming', tone: 'Success' }
    ),
    Match.exhaustive
  )

/**
 * The channel is opened inside the RPC transport, so its protocol id is not exposed here;
 * the parameters are the ones the transport opens it with.
 */
export const summarize = (model: RpcChannelModel): ChannelSummary => ({
  ...Option.match(model.maybeConfig, {
    onNone: () => ({ subtitle: '—', parameters: {} }),
    onSome: ({ serviceName, methodName }) => ({
      subtitle: `${serviceName} · ${methodName}`,
      parameters: { service: serviceName, methodName },
    }),
  }),
  maybeStatus: Option.some(statusOf(model)),
  maybeChannelId: Option.none(),
  errors: model.errorLog.errors,
})
