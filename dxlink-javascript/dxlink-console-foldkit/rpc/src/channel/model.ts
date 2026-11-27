import { Clock, Effect, Schema } from 'effect'

import {
  ChannelCard,
  ErrorLog,
  emptyErrorLog,
  formatLocalTime,
  openChannelCard,
} from '@dxfeed/dxlink-console-foldkit-core'

import { Config, Validation } from '../request/model'

/**
 * Where the call stands. `Opening` lasts until the live call reports whether it opened.
 * `Closed` is the user having closed the card, and it is final: whatever the call still
 * reports afterwards leaves it closed.
 */
export const CallState = Schema.Literals(['Opening', 'Active', 'Completed', 'Failed', 'Closed'])
export type CallState = typeof CallState.Type

/** A message with the local time it was observed at, kept as the protobuf-JSON text. */
export const StampedJson = Schema.Struct({
  time: Schema.String,
  json: Schema.String,
})
export type StampedJson = typeof StampedJson.Type

/** Stamp a message with the local time it is observed at. */
export const stampJson = (json: string): Effect.Effect<StampedJson> =>
  Effect.map(Clock.currentTimeMillis, (millis) => ({
    time: formatLocalTime(millis),
    json,
  }))

/** One message exchanged on the call. `id` is its identity in a keyed list. */
export const MessageEntry = Schema.Struct({
  id: Schema.Finite,
  time: Schema.String,
  json: Schema.String,
})
export type MessageEntry = typeof MessageEntry.Type

/**
 * How many messages one call retains in each direction. A streaming RPC left open produces
 * an unbounded number of them, and only the most recent are useful in a console.
 */
export const MAX_MESSAGES = 200

export const RpcChannelModel = Schema.Struct({
  config: Config,
  callState: CallState,
  /** Requests sent, newest first. More than one only for a bidirectional method. */
  requests: Schema.Array(MessageEntry),
  /** Responses received, newest first. */
  responses: Schema.Array(MessageEntry),
  nextEntryId: Schema.Finite,
  errorLog: ErrorLog,
  /** The next request of a bidirectional call, as it is being edited. */
  sendJson: Schema.String,
  sendValidation: Validation,
  card: ChannelCard,
})
export type RpcChannelModel = typeof RpcChannelModel.Type

/** A channel whose call is opening, its send box on the shape of the method's request. */
export const openingModel = (config: Config): RpcChannelModel => ({
  config,
  callState: 'Opening',
  requests: [],
  responses: [],
  nextEntryId: 1,
  errorLog: emptyErrorLog(),
  sendJson: config.requestTemplate,
  sendValidation: Validation.Pending(),
  card: openChannelCard(),
})

export const isClosed = (model: RpcChannelModel): boolean => model.callState === 'Closed'

/** The call is opening or open, so it needs its live side. */
export const needsConnection = (model: RpcChannelModel): boolean =>
  model.callState === 'Opening' || model.callState === 'Active'

/** The next request can be edited while the call may still take one. */
export const canDraft = (model: RpcChannelModel): boolean => needsConnection(model)

/** The next request can be sent: the call is open and the request, as it reads, passed its check. */
export const canSend = (model: RpcChannelModel): boolean =>
  model.callState === 'Active' && model.sendValidation._tag === 'Valid'
