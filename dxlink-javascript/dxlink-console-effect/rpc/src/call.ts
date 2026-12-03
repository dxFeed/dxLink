import { Array, Effect, MutableRef, Option, Predicate, Result, Schema } from 'effect'
import { Observable, type Subscriber } from 'rxjs'

import type { DescMethod, DescService, Message } from '@bufbuild/protobuf'
import { type DXLinkClient, DXLinkLogLevel } from '@dxfeed/dxlink-api'
import { createDXLinkDynamicService } from '@dxfeed/dxlink-protobuf-es'

import { MAX_PENDING_REQUESTS, OPENING_REQUEST_SEQ } from './channel/model'
import { Descriptors } from './domain'
import type { CallHandle, SendReceipt } from './service'

/** What a live call reports on its own, before it is stamped with a time. */
export type CallEvent =
  | Readonly<{ _tag: 'Response'; json: string }>
  /** The requests up to and including `throughSeq` went out on the open channel. */
  | Readonly<{ _tag: 'Sent'; throughSeq: number }>
  | Readonly<{ _tag: 'Ended' }>
  | Readonly<{ _tag: 'Failed'; type: string; message: string }>

/** Why a call could not be made or continued, in the shape of a protocol error. */
export class CallFailure extends Schema.TaggedError<CallFailure>()('CallFailure', {
  type: Schema.String,
  message: Schema.String,
}) {}

/** A failure the console found on its own side, which has no protocol error type. */
export const unknownFailure = (message: string): CallFailure =>
  new CallFailure({ type: 'UNKNOWN', message })

/**
 * A call's failure as a protocol error.
 *
 * The interaction models carry errors differently from the other services: there is no
 * channel object to listen on, the failure arrives on the Observable. An error from the
 * server already has a type and a message and is forwarded as it is; anything else — a
 * decode failure, say — is reported as UNKNOWN.
 */
export const describeCallFailure = (error: unknown): CallFailure =>
  Predicate.hasProperty(error, 'type') &&
  Predicate.isString(error.type) &&
  Predicate.hasProperty(error, 'message') &&
  Predicate.isString(error.message)
    ? new CallFailure({ type: error.type, message: error.message })
    : unknownFailure(error instanceof Error ? error.message : String(error))

/** A message as the protobuf-JSON text that crosses the wire. */
export const formatWireJson = (method: DescMethod, message: Message): string =>
  Descriptors.stringifyJson(Descriptors.formatMessage(method.input, message))

/** What a response reports: its protobuf-JSON text, or the failure to format it. */
const responseEvent = (method: DescMethod, response: Message): CallEvent =>
  Result.match(
    Result.try({
      try: () => Descriptors.stringifyJson(Descriptors.formatMessage(method.output, response)),
      catch: describeCallFailure,
    }),
    {
      onSuccess: (json): CallEvent => ({ _tag: 'Response', json }),
      onFailure: ({ type, message }): CallEvent => ({ _tag: 'Failed', type, message }),
    }
  )

export const CALL_NOT_OPEN = 'The call is no longer open.'

/** A request a bidirectional call holds until its channel opens, with its place in the call. */
type PendingRequest = Readonly<{ seq: number; request: Record<string, unknown> }>

type InputState =
  /** The transport has not subscribed yet: the channel is not open. */
  | Readonly<{ _tag: 'Buffering'; pending: ReadonlyArray<PendingRequest> }>
  /** The channel is open and the transport takes each request as it comes. */
  | Readonly<{ _tag: 'Forwarding'; subscriber: Subscriber<Record<string, unknown>> }>
  /** The transport let go of the requests, or the call was stopped. */
  | Readonly<{ _tag: 'Detached' }>

/**
 * The request stream of one bidirectional call, as the transport reads it.
 *
 * `submit` hands it a request and says where that request went: straight onto the open
 * channel, or into the pre-open buffer. `complete` ends the stream.
 */
export type RequestInput = Readonly<{
  requests: Observable<Record<string, unknown>>
  submit: (request: Record<string, unknown>) => Result.Result<SendReceipt, CallFailure>
  complete: () => void
}>

/**
 * The request stream of a bidirectional call.
 *
 * The dxLink RPC transport subscribes to a bidirectional call's requests only once the server
 * has confirmed the channel with CHANNEL_OPENED, and it runs such a call with retry disabled,
 * so it subscribes at most once. Until then the requests wait here, at most
 * {@link MAX_PENDING_REQUESTS} of them; the first subscription drains them in order, and from
 * then on each request is passed straight to the transport and nothing is retained. Every
 * request is numbered in the order it was submitted, the opening one
 * {@link OPENING_REQUEST_SEQ}, and `onSent` is told how far the drain got, so the channel can
 * tell a request submitted locally from one that went out on the wire.
 *
 * Once the transport lets go of the stream — the channel closed — further requests are
 * refused; a later subscription, which the transport does not make, would see only what is
 * submitted after it.
 *
 * The transport calls `subscribe` and its teardown from its own listeners, where no Effect is
 * running, so the state is a `MutableRef`.
 */
export const makeRequestInput = (onSent: (throughSeq: number) => void): RequestInput => {
  const state = MutableRef.make<InputState>({ _tag: 'Buffering', pending: [] })
  const nextSeq = MutableRef.make(OPENING_REQUEST_SEQ)

  const takeSeq = (): number => {
    const seq = MutableRef.get(nextSeq)
    MutableRef.set(nextSeq, seq + 1)

    return seq
  }

  /** Pass a request to the transport; whether it went out is whether the stream survived it. */
  const forward = (
    subscriber: Subscriber<Record<string, unknown>>,
    request: Record<string, unknown>
  ) => {
    subscriber.next(request)

    return !subscriber.closed
  }

  const requests = new Observable<Record<string, unknown>>((subscriber) => {
    const current = MutableRef.get(state)
    MutableRef.set(state, { _tag: 'Forwarding', subscriber })
    if (current._tag === 'Buffering') {
      let throughSeq = 0
      for (const { seq, request } of current.pending) {
        if (!forward(subscriber, request)) {
          break
        }
        throughSeq = seq
      }
      if (throughSeq > 0) {
        onSent(throughSeq)
      }
    }

    return () => {
      const now = MutableRef.get(state)
      if (now._tag === 'Forwarding' && now.subscriber === subscriber) {
        MutableRef.set(state, { _tag: 'Detached' })
      }
    }
  })

  const submit = (request: Record<string, unknown>): Result.Result<SendReceipt, CallFailure> => {
    const current = MutableRef.get(state)
    if (current._tag === 'Detached') {
      return Result.fail(unknownFailure(CALL_NOT_OPEN))
    }
    if (current._tag === 'Forwarding') {
      const seq = takeSeq()

      return Result.succeed({ seq, isOnWire: forward(current.subscriber, request) })
    }
    if (current.pending.length >= MAX_PENDING_REQUESTS) {
      return Result.fail(
        unknownFailure(
          `${MAX_PENDING_REQUESTS} requests are already waiting for the channel to open.`
        )
      )
    }
    const seq = takeSeq()
    MutableRef.set(state, {
      _tag: 'Buffering',
      pending: Array.append(current.pending, { seq, request }),
    })

    return Result.succeed({ seq, isOnWire: false })
  }

  const complete = () => {
    const current = MutableRef.get(state)
    MutableRef.set(state, { _tag: 'Detached' })
    if (current._tag === 'Forwarding') {
      current.subscriber.complete()
    }
  }

  return { requests, submit, complete }
}

/**
 * Bind a service descriptor to the connection and call one method of it.
 *
 * Each call opens its own channel; stopping the call releases it. Everything the call
 * reports afterwards goes to `onEvent`. Fails when the call cannot be made at all.
 *
 * The transport sends a call's requests only once its channel is opened. A bidirectional
 * call's requests go through {@link makeRequestInput}, which says when they went out; the
 * opening request of any other call is known to have gone out only once a response arrives.
 */
export const startCall = Effect.fnUntraced(function* (
  client: DXLinkClient,
  service: DescService,
  method: DescMethod,
  request: Message,
  onEvent: (event: CallEvent) => void
): Effect.fn.Return<CallHandle, CallFailure> {
  const bound = yield* Effect.try({
    try: () =>
      createDXLinkDynamicService(client, service, {
        // NOTE: a descriptor chosen at runtime may declare methods the wire cannot carry; the
        // picker never offers them, and the rest of the service stays callable.
        skipUnsupportedMethods: true,
        logLevel: DXLinkLogLevel.DEBUG,
      }),
    catch: describeCallFailure,
  })
  const call = bound[method.localName]
  if (call === undefined) {
    return yield* unknownFailure(`${service.typeName} does not expose ${method.name}`)
  }

  const maybeInput =
    method.methodKind === 'bidi_streaming'
      ? Option.some(
          makeRequestInput((throughSeq) => {
            onEvent({ _tag: 'Sent', throughSeq })
          })
        )
      : Option.none()

  const subscription = yield* Effect.try({
    try: () =>
      Option.match(maybeInput, {
        onNone: () => call({ ...request }),
        onSome: (input) => {
          const output = call(input.requests)
          // NOTE: the stream is fresh and not yet subscribed, so the opening request is
          // buffered and cannot be refused.
          input.submit({ ...request })

          return output
        },
      }).subscribe({
        next: (response) => {
          onEvent(responseEvent(method, response))
        },
        error: (error: unknown) => {
          const { type, message } = describeCallFailure(error)
          onEvent({ _tag: 'Failed', type, message })
        },
        complete: () => {
          onEvent({ _tag: 'Ended' })
        },
      }),
    catch: describeCallFailure,
  })

  return {
    method,
    maybeSend: Option.map(
      maybeInput,
      (input) => (message: Message) =>
        Effect.flatMap(
          Effect.try({
            try: () => input.submit({ ...message }),
            catch: describeCallFailure,
          }),
          Effect.fromResult
        )
    ),
    // NOTE: the subscription is released even when completing the request stream fails, so
    // a failed stop never leaves the call listening.
    stop: Option.match(maybeInput, {
      onNone: () => Effect.void,
      onSome: (input) =>
        Effect.ignore(
          Effect.try(() => {
            input.complete()
          })
        ),
    }).pipe(
      Effect.ensuring(
        Effect.ignore(
          Effect.try(() => {
            subscription.unsubscribe()
          })
        )
      )
    ),
  }
})
