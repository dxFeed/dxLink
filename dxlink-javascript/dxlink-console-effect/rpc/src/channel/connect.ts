import { Array, Clock, Duration, Effect, Option, Queue, type Scope, Stream, pipe } from 'effect'

import type { DescMethod, DescService, Message as ProtobufMessage } from '@bufbuild/protobuf'
import {
  type ChannelConnect,
  DxLinkClient,
  formatLocalTime,
  reportError,
} from '@dxfeed/dxlink-console-effect-core'

import {
  type CallEvent,
  type CallFailure,
  describeCallFailure,
  formatWireJson,
  startCall,
  unknownFailure,
} from '../call'
import { Descriptors } from '../domain'
import type { Config } from '../request/model'
import { type CallHandle, RpcHandles, type RpcRegistry, resolveMethod } from '../service'
import { RpcChannelMessage } from './message'
import { stampJson } from './model'

/**
 * What the live side of a channel opens: the call its config names, filed under its card.
 * `None` when the card's config could not be read.
 */
export type CallChannel = Readonly<{ channelId: string; maybeConfig: Option.Option<Config> }>

export const UNREADABLE_CONFIG = 'The configuration of this RPC channel could not be read.'

const EVENT_WINDOW = Duration.millis(100)
const EVENT_WINDOW_SIZE = 512

const isReceivedResponses = RpcChannelMessage.is('ReceivedResponses')

/**
 * Turn what a live call reported within one window into messages, in order. Consecutive
 * responses become one message, so a fast stream costs one update per window rather than one
 * per response.
 */
export const toMessages = (
  events: ReadonlyArray<CallEvent>,
  time: string
): ReadonlyArray<RpcChannelMessage> =>
  Array.reduce(events, Array.empty<RpcChannelMessage>(), (messages, event) => {
    if (event._tag === 'Ended') {
      return Array.append(messages, RpcChannelMessage.EndedCall())
    }
    if (event._tag === 'Failed') {
      return Array.append(
        messages,
        RpcChannelMessage.FailedCall({ error: { type: event.type, message: event.message, time } })
      )
    }
    const response = { time, json: event.json }

    return pipe(
      Array.last(messages),
      Option.filter(isReceivedResponses),
      Option.match({
        onNone: () =>
          Array.append(messages, RpcChannelMessage.ReceivedResponses({ responses: [response] })),
        onSome: (last) =>
          Array.append(
            Array.dropRight(messages, 1),
            RpcChannelMessage.ReceivedResponses({
              responses: Array.append(last.responses, response),
            })
          ),
      })
    )
  })

/**
 * Emit what the call reports, one window at a time, each window stamped with the local time
 * it is emitted at. A terminal event flushes the final window and finishes the worker.
 */
const forwardEvents = (
  events: Queue.Dequeue<CallEvent>,
  emit: (message: RpcChannelMessage) => void
): Effect.Effect<void> =>
  Stream.fromQueue(events).pipe(
    Stream.takeUntil((event) => event._tag === 'Ended' || event._tag === 'Failed'),
    Stream.groupedWithin(EVENT_WINDOW_SIZE, EVENT_WINDOW),
    Stream.runForEach((window) =>
      Effect.map(Clock.currentTimeMillis, (millis) => {
        Array.forEach(toMessages(window, formatLocalTime(millis)), emit)
      })
    )
  )

/**
 * How a call reaches the wire: the connection it is made on, and the binding that makes it.
 *
 * `start` fails when the call cannot be made at all; whatever the call reports afterwards
 * goes to `onEvent`.
 */
export type CallTransport<Client, Services> = Readonly<{
  client: Effect.Effect<Client, CallFailure, Services>
  start: (
    client: Client,
    service: DescService,
    method: DescMethod,
    request: ProtobufMessage,
    onEvent: (event: CallEvent) => void
  ) => Effect.Effect<CallHandle, CallFailure>
}>

/**
 * Start a call and file it under the channel's id for as long as the scope lasts.
 *
 * The call is filed in the same uninterruptible step that starts it, so a call that is
 * running is always one the scope releases. Releasing removes it from the handles first and
 * then stops it, so it is no longer addressable whether or not stopping it fails.
 */
const acquireCall = Effect.fnUntraced(function* (
  channelId: string,
  start: Effect.Effect<CallHandle, CallFailure>
): Effect.fn.Return<CallHandle, CallFailure, Scope.Scope | RpcHandles> {
  const handles = yield* RpcHandles

  return yield* Effect.acquireRelease(
    Effect.tap(start, (handle) => handles.put(channelId, handle)),
    (handle) => Effect.andThen(handles.take(channelId), handle.stop)
  )
})

/**
 * Resolve the call's descriptors from the registry the channel's config names, start the
 * call, and report how that went. The request is parsed again here because the channel holds
 * it as text; a request the form let through parses.
 *
 * Everything that can fail is done before the call is started, so a failure leaves nothing
 * running.
 */
const openCall = Effect.fnUntraced(
  function* <Client, Services>(
    transport: CallTransport<Client, Services>,
    { channelId, maybeConfig }: CallChannel,
    onEvent: (event: CallEvent) => void
  ): Effect.fn.Return<
    RpcChannelMessage,
    CallFailure,
    Scope.Scope | RpcRegistry | RpcHandles | Services
  > {
    if (Option.isNone(maybeConfig)) {
      return yield* unknownFailure(UNREADABLE_CONFIG)
    }
    const config = maybeConfig.value
    const { service, method } = yield* Effect.mapError(
      resolveMethod({
        registryId: config.registryId,
        serviceName: config.serviceName,
        methodLocalName: config.methodLocalName,
      }),
      (error) => unknownFailure(error.message)
    )
    const client = yield* transport.client

    const request = yield* Effect.mapError(
      Descriptors.parseRequest(method.input, config.requestJson),
      (error) => unknownFailure(error.message)
    )
    const sentJson = yield* Effect.try({
      try: () => formatWireJson(method, request),
      catch: describeCallFailure,
    })

    yield* acquireCall(channelId, transport.start(client, service, method, request, onEvent))

    return RpcChannelMessage.SucceededOpenCall({ sent: yield* stampJson(sentJson) })
  },
  Effect.catch((failure) =>
    Effect.map(reportError(failure), (error) => RpcChannelMessage.FailedOpenCall({ error }))
  )
)

/**
 * The live side of a channel over a given transport.
 *
 * Opens the call the channel's config names and keeps it filed under the channel's id until
 * the scope closes, which stops it. Emits whether the call opened, then what it reports:
 * responses in windows of about a tenth of a second, its end, its failure. A call that cannot
 * be opened is a `FailedOpenCall` message, never a failure of the Effect.
 *
 * The call's events are offered to a queue from its listener, which runs outside any fiber;
 * the queue exists before the call starts, so nothing it reports before forwarding begins is
 * lost.
 */
export const makeConnect = <Client, Services>(transport: CallTransport<Client, Services>) =>
  Effect.fnUntraced(function* (
    channel: CallChannel,
    emit: (message: RpcChannelMessage) => void
  ): Effect.fn.Return<void, never, Scope.Scope | RpcRegistry | RpcHandles | Services> {
    const events = yield* Effect.acquireRelease(Queue.unbounded<CallEvent>(), Queue.shutdown)

    const opened = yield* openCall(transport, channel, (event) => {
      Queue.offerUnsafe(events, event)
    })
    emit(opened)
    if (opened._tag === 'SucceededOpenCall') {
      yield* forwardEvents(events, emit)
    }
  })

/** The live side of a channel on the console's dxLink connection. */
export const connect: ChannelConnect<
  CallChannel,
  RpcChannelMessage,
  RpcRegistry | RpcHandles | DxLinkClient
> = makeConnect({
  client: DxLinkClient.useSync((client) => client),
  start: startCall,
})
