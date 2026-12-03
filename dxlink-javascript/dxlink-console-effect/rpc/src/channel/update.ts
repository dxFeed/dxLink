import { UiStruct } from 'effect/ui'
import { Array, Match, Option, pipe } from 'effect'

import {
  type ChannelStatus,
  type ChannelSummary,
  type ReportedError,
  closeChannelCard,
  prependError,
} from '@dxfeed/dxlink-console-effect-core'

import { Validation } from '../request/model'
import {
  MAX_MESSAGES,
  type MessageEntry,
  OPENING_REQUEST_SEQ,
  type RequestEntry,
  type RpcChannelModel,
  type StampedJson,
} from './model'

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

/** The requests up to `throughSeq` went out on the wire. Requests go out in order. */
export const markSent = (model: RpcChannelModel, throughSeq: number): RpcChannelModel =>
  throughSeq > model.wireSeq ? UiStruct.evolve(model, { wireSeq: throughSeq }) : model

/**
 * Record a request handed to the call, at its place `seq`; `isOnWire` when it went straight
 * out on the open channel, which means every request before it did too.
 */
export const recordRequest = (
  model: RpcChannelModel,
  { time, json }: StampedJson,
  seq: number,
  isOnWire: boolean
): RpcChannelModel => {
  const entry: RequestEntry = { id: model.nextEntryId, seq, time, json }
  const recorded = UiStruct.evolve(model, {
    requests: (requests) => Array.take(Array.prepend(requests, entry), MAX_MESSAGES),
    nextEntryId: (nextEntryId) => nextEntryId + 1,
  })

  return isOnWire ? markSent(recorded, seq) : recorded
}

/**
 * Record responses. A response means the channel opened, so the opening request went out,
 * which is the only sign of that for a call that is not bidirectional.
 */
export const recordResponses = (
  model: RpcChannelModel,
  responses: ReadonlyArray<StampedJson>
): RpcChannelModel =>
  markSent(
    UiStruct.evolve(model, {
      responses: (entries) => prependEntries(entries, responses, model.nextEntryId),
      nextEntryId: (nextEntryId) => nextEntryId + responses.length,
    }),
    Array.isReadonlyArrayEmpty(responses) ? 0 : OPENING_REQUEST_SEQ
  )

export const fail = (model: RpcChannelModel, error: ReportedError): RpcChannelModel =>
  UiStruct.evolve(model, {
    errorLog: (errorLog) => prependError(errorLog, error),
    callState: 'Failed',
  })

/**
 * The call reported that it was started: record the request it opened with, submitted locally
 * until the channel opens.
 */
export const open = (model: RpcChannelModel, submitted: StampedJson): RpcChannelModel =>
  UiStruct.evolve(recordRequest(model, submitted, OPENING_REQUEST_SEQ, false), {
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
 * The channel once the user closed its card: a read-only record of what was exchanged, to
 * which nothing can be sent and nothing the call reports is added. Unlisting its live side
 * releases the call. A call that was still running is `Closed`; one that had already
 * completed or failed keeps that outcome.
 */
export const close = (model: RpcChannelModel): RpcChannelModel =>
  UiStruct.evolve(model, {
    callState: (callState) =>
      callState === 'Opening' || callState === 'Active' ? 'Closed' : callState,
    card: closeChannelCard,
  })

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
