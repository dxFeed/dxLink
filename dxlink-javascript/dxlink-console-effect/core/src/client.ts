import { Context, Effect, Layer, Option, Predicate, Queue, Schema } from 'effect'

import {
  type DXLinkAuthState,
  type DXLinkClient,
  type DXLinkConnectionDetails,
  DXLinkConnectionState,
  type DXLinkError,
  DXLinkLogLevel,
  DXLinkWebSocketClient,
} from '@dxfeed/dxlink-api'

import type { ClientParams, ClientStatus, ConnectionDetails } from './model'

/**
 * The dxLink client of the current session.
 *
 * One client serves the whole session: every channel shares it. The console's `Session`
 * component provides it to everything below it, so it exists exactly while a session is
 * rendered: it is built when the session mounts and closed when it unmounts. A channel
 * plugin's Channel component, its Commands and its live work read it with `yield* DxLinkClient`;
 * a test provides a fake with `Layer.succeed(DxLinkClient, client)`.
 */
export class DxLinkClient extends Context.Service<DxLinkClient, DXLinkClient>()(
  '@dxfeed/dxlink-console-effect-core/DxLinkClient'
) {}

/** The service a Command, a Subscription or a component requires in order to read {@link DxLinkClient}. */
export type DxLinkClientService = DxLinkClient

/** The client of a session could not be created or could not start connecting. */
export class ClientBuildError extends Schema.TaggedError<ClientBuildError>()('ClientBuildError', {
  cause: Schema.Defect(),
}) {
  /** What the console logs for it. */
  get reason(): string {
    return Predicate.isError(this.cause) ? this.cause.message : 'Failed to create client'
  }
}

/** The client of a session threw when it was asked to act. */
export class ClientCallError extends Schema.TaggedError<ClientCallError>()('ClientCallError', {
  cause: Schema.Defect(),
}) {
  /** What the console logs for it. */
  get reason(): string {
    return Predicate.isError(this.cause) ? this.cause.message : globalThis.String(this.cause)
  }
}

/** Ask the client of the session to act, failing with what it throws. */
export const callClient = Effect.fn('callClient')(function* (act: (client: DXLinkClient) => void) {
  const client = yield* DxLinkClient
  yield* Effect.try({
    try: () => act(client),
    catch: (cause) => new ClientCallError({ cause }),
  })
})

/**
 * How a session creates its client.
 *
 * A debug console deliberately limits reconnection to one attempt and logs at DEBUG: what the
 * protocol does is the thing being looked at. A test replaces the factory with
 * `Layer.succeed(DxLinkClientFactory, (params) => fake)` to drive a client it controls.
 */
export const DxLinkClientFactory = Context.Reference<(params: ClientParams) => DXLinkClient>(
  '@dxfeed/dxlink-console-effect-core/DxLinkClientFactory',
  {
    defaultValue: () => (params) =>
      new DXLinkWebSocketClient({
        keepaliveInterval: params.keepaliveInterval,
        keepaliveTimeout: params.keepaliveTimeout,
        acceptKeepaliveTimeout: params.acceptKeepaliveTimeout,
        logLevel: DXLinkLogLevel.DEBUG,
        maxReconnectAttempts: 1,
      }),
  }
)

const toConnectionDetails = (details: DXLinkConnectionDetails): ConnectionDetails => ({
  clientVersion: details.clientVersion,
  maybeServerVersion: Option.fromNullishOr(details.serverVersion),
  maybeServerKeepaliveTimeout: Option.fromNullishOr(details.serverKeepaliveTimeout),
})

/** Read the connection straight off the client. Details only exist while a connection does. */
export const readClientStatus = (client: DXLinkClient): ClientStatus => {
  const connection = client.getConnectionState()

  return {
    connection,
    maybeDetails:
      connection === DXLinkConnectionState.NOT_CONNECTED
        ? Option.none()
        : Option.some(toConnectionDetails(client.getConnectionDetails())),
  }
}

/**
 * One thing a session's client reported, in the order its listeners were called.
 *
 * `ChangedConnection` carries the status read when the connection changed, since a later read
 * would describe a later moment. An error is kept as the client gave it: it is stamped with
 * the time when the session takes it from the queue.
 */
export type ClientReport =
  | Readonly<{ _tag: 'ChangedConnection'; status: ClientStatus }>
  | Readonly<{ _tag: 'ChangedAuth'; auth: DXLinkAuthState }>
  | Readonly<{ _tag: 'ReportedError'; error: DXLinkError }>

/**
 * What the client of the session has reported and the session has not yet taken.
 *
 * The client's listeners are attached before it is asked to connect and write here, so what
 * `connect` reports synchronously — an invalid URL fails at once — waits for the session to
 * take it instead of being lost. The session drains it for as long as it is mounted, and the
 * client reports a few things per connection attempt, so it is not bounded.
 */
export class ClientReports extends Context.Service<ClientReports, Queue.Dequeue<ClientReport>>()(
  '@dxfeed/dxlink-console-effect-core/ClientReports'
) {}

/**
 * The client of one session, built when the Layer is built and closed when it is released.
 *
 * The client is created with its close finalizer, its listeners are attached, and only then is
 * it asked to connect. The listeners are removed before the client is closed, so closing an
 * unmounted session's client reports nothing.
 */
export const makeClientLayer = (
  params: ClientParams
): Layer.Layer<DxLinkClient | ClientReports, ClientBuildError> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const makeClient = yield* DxLinkClientFactory
      const reports = yield* Queue.unbounded<ClientReport>()
      const client = yield* Effect.acquireRelease(
        Effect.try({
          try: () => makeClient(params),
          catch: (cause) => new ClientBuildError({ cause }),
        }),
        (created) =>
          Effect.sync(() => {
            created.close()
          })
      )
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          // NOTE: the client calls these synchronously, where no Effect is running.
          const handleConnectionState = () => {
            Queue.offerUnsafe(reports, {
              _tag: 'ChangedConnection',
              status: readClientStatus(client),
            })
          }
          const handleAuthState = (auth: DXLinkAuthState) => {
            Queue.offerUnsafe(reports, { _tag: 'ChangedAuth', auth })
          }
          const handleError = (error: DXLinkError) => {
            Queue.offerUnsafe(reports, { _tag: 'ReportedError', error })
          }
          client.addConnectionStateChangeListener(handleConnectionState)
          client.addAuthStateChangeListener(handleAuthState)
          client.addErrorListener(handleError)

          return { handleConnectionState, handleAuthState, handleError }
        }),
        ({ handleConnectionState, handleAuthState, handleError }) =>
          Effect.sync(() => {
            client.removeConnectionStateChangeListener(handleConnectionState)
            client.removeAuthStateChangeListener(handleAuthState)
            client.removeErrorListener(handleError)
          })
      )
      yield* Effect.try({
        try: () => {
          client.connect(params.url)
        },
        catch: (cause) => new ClientBuildError({ cause }),
      })

      return Context.make(DxLinkClient, client).pipe(Context.add(ClientReports, reports))
    })
  )
