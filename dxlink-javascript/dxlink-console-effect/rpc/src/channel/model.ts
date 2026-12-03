import { Array, Clock, Effect, Option, Schema } from 'effect'

import {
  ChannelCard,
  ErrorLog,
  emptyErrorLog,
  formatLocalTime,
  isChannelCardOpen,
  openChannelCard,
} from '@dxfeed/dxlink-console-effect-core'

import { Config, Validation } from '../request/model'

/**
 * Where the call stands. `Opening` lasts until the live call reports whether it could be
 * started. `Closed` is the user having closed the card while the call was still running; a
 * call that had already completed or failed keeps that outcome when its card is closed.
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

/**
 * A request handed to the call. `seq` is its place among the call's requests, the opening one
 * first; whether it went out on the wire is `seq <= wireSeq` of the channel.
 */
export const RequestEntry = Schema.Struct({
  id: Schema.Finite,
  seq: Schema.Finite,
  time: Schema.String,
  json: Schema.String,
})
export type RequestEntry = typeof RequestEntry.Type

/** The place of the request a call is opened with. */
export const OPENING_REQUEST_SEQ = 1

/**
 * How many requests of a bidirectional call may wait for its channel to open. The transport
 * sends nothing before the server confirms the channel, and a server that never does must not
 * make the console hold requests without limit.
 */
export const MAX_PENDING_REQUESTS = 64

export const RpcChannelModel = Schema.Struct({
  /** What the channel was opened with; `None` when the card's config could not be read. */
  maybeConfig: Schema.Option(Config),
  callState: CallState,
  /**
   * Requests handed to the call, newest first, whether or not they went out yet. More than one
   * only for a bidirectional method.
   */
  requests: Schema.Array(RequestEntry),
  /**
   * The requests up to this place went out on the wire; 0 while none has. The transport sends
   * nothing until the server confirms the channel, so a request is submitted locally first.
   */
  wireSeq: Schema.Finite,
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

/**
 * A channel whose call is opening, its send box on the shape of the method's request. A
 * config that could not be read opens nothing: the live side reports that as a failed open.
 */
export const openingModel = (maybeConfig: Option.Option<Config>): RpcChannelModel => ({
  maybeConfig,
  callState: 'Opening',
  requests: [],
  wireSeq: 0,
  responses: [],
  nextEntryId: 1,
  errorLog: emptyErrorLog(),
  sendJson: Option.match(maybeConfig, {
    onNone: () => '',
    onSome: (config) => config.requestTemplate,
  }),
  sendValidation: Validation.Pending(),
  card: openChannelCard(),
})

/** The user closed the card: what it shows is a record, and nothing changes it any more. */
export const isClosed = (model: RpcChannelModel): boolean => !isChannelCardOpen(model.card)

/** The request went out on the wire, rather than only being handed to the call. */
export const isOnWire = (model: RpcChannelModel, entry: RequestEntry): boolean =>
  entry.seq <= model.wireSeq

/** How many requests the call holds that have not gone out on the wire. */
export const pendingRequestCount = (model: RpcChannelModel): number =>
  Array.countBy(model.requests, (entry) => !isOnWire(model, entry))

/** The method keeps taking requests after the channel is open. */
export const isBidirectional = (model: RpcChannelModel): boolean =>
  Option.exists(model.maybeConfig, (config) => config.isBidirectional)

/** The call is opening or open, so it needs its live side. */
export const needsConnection = (model: RpcChannelModel): boolean =>
  model.callState === 'Opening' || model.callState === 'Active'

/** The next request can be edited while the call may still take one. */
export const canDraft = (model: RpcChannelModel): boolean => needsConnection(model)

/**
 * The next request can be sent: the call is open, the request, as it reads, passed its check,
 * and fewer than {@link MAX_PENDING_REQUESTS} requests wait for the channel to open.
 */
export const canSend = (model: RpcChannelModel): boolean =>
  model.callState === 'Active' &&
  model.sendValidation._tag === 'Valid' &&
  pendingRequestCount(model) < MAX_PENDING_REQUESTS
