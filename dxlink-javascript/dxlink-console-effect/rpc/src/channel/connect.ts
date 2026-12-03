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
import { type CallHandle, RpcHandle, type RpcRegistry, resolveMethod } from '../service'
import { RpcChannelMessage } from './message'
import { stampJson } from './model'

/**
 * What the live side of a channel opens: the call its config names. `None` when the card's
 * config could not be read.
 */
export type CallChannel = Readonly<{ maybeConfig: Option.Option<Config> }>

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
    if (event._tag === 'Sent') {
      return Array.append(
        messages,
        RpcChannelMessage.SentRequests({ throughSeq: event.throughSeq })
      )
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
 * Start a call and publish it in the card's slot for as long as the scope lasts.
 *
 * The call is started in an uninterruptible step that registers its stop with the scope, so a
 * call that is running is always one the scope releases. It is published afterwards, so its
 * release runs first: the slot is cleared before the call is stopped, and the call is no
 * longer addressable whether or not stopping it fails.
 */
const acquireCall = Effect.fnUntraced(function* (
  start: Effect.Effect<CallHandle, CallFailure>
): Effect.fn.Return<CallHandle, CallFailure, Scope.Scope | RpcHandle> {
  const slot = yield* RpcHandle
  const handle = yield* Effect.acquireRelease(start, (handle) => handle.stop)
  yield* slot.publish(handle)

  return handle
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
    { maybeConfig }: CallChannel,
    onEvent: (event: CallEvent) => void
  ): Effect.fn.Return<
    RpcChannelMessage,
    CallFailure,
    Scope.Scope | RpcRegistry | RpcHandle | Services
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
    const submittedJson = yield* Effect.try({
      try: () => formatWireJson(method, request),
      catch: describeCallFailure,
    })

    yield* acquireCall(transport.start(client, service, method, request, onEvent))

    return RpcChannelMessage.SucceededOpenCall({ submitted: yield* stampJson(submittedJson) })
  },
  Effect.catch((failure) =>
    Effect.map(reportError(failure), (error) => RpcChannelMessage.FailedOpenCall({ error }))
  )
)

/**
 * The live side of a channel over a given transport.
 *
 * Opens the call the channel's config names and keeps it in the card's {@link RpcHandle} slot
 * until the scope closes, which stops it. Emits whether the call could be started, then what
 * it reports: how far its requests went out on the wire, responses in windows of about a
 * tenth of a second, its end, its failure. A call that cannot be started is a
 * `FailedOpenCall` message, never a failure of the Effect.
 *
 * The call's events are offered to a queue from its listener, which runs outside any fiber;
 * the queue exists before the call starts, so nothing it reports before forwarding begins is
 * lost.
 */
export const makeConnect = <Client, Services>(transport: CallTransport<Client, Services>) =>
  Effect.fnUntraced(function* (
    channel: CallChannel,
    emit: (message: RpcChannelMessage) => void
  ): Effect.fn.Return<void, never, Scope.Scope | RpcRegistry | RpcHandle | Services> {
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
  RpcRegistry | RpcHandle | DxLinkClient
> = makeConnect({
  client: DxLinkClient.useSync((client) => client),
  start: startCall,
})
