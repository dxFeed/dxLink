import { Context, Effect, HashMap, Layer, Option, Predicate, Ref, Schema } from 'effect'

import { type DXLinkClient, DXLinkLogLevel, DXLinkWebSocketClient } from '@dxfeed/dxlink-api'

import type { ClientParams } from './model'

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

/** A Command addressed a session whose client is gone. */
export class SessionClientNotFound extends Schema.TaggedError<SessionClientNotFound>()(
  'SessionClientNotFound',
  { sessionId: Schema.Finite }
) {
  /** What the console logs for it. */
  get reason(): string {
    return 'No connection is open.'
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

/**
 * The clients of the console's sessions, by session id.
 *
 * The console's connection panel reconnects the client and authorizes it, but the client
 * belongs to the `Session` component below the console. Each session's client registers
 * itself here for as long as it lives, so the console's Commands find it by the session id
 * in the console's Model, and find `None` once the session is gone.
 */
export class SessionClients extends Context.Service<
  SessionClients,
  Readonly<{
    register: (sessionId: number, client: DXLinkClient) => Effect.Effect<void>
    unregister: (sessionId: number) => Effect.Effect<void>
    get: (sessionId: number) => Effect.Effect<Option.Option<DXLinkClient>>
    /** Ask the client of a session to act, failing when it is gone or throws. */
    call: (
      sessionId: number,
      act: (client: DXLinkClient) => void
    ) => Effect.Effect<void, SessionClientNotFound | ClientCallError>
  }>
>()('@dxfeed/dxlink-console-effect-core/SessionClients') {
  static readonly layer = Layer.effect(
    SessionClients,
    Effect.gen(function* () {
      const clients = yield* Ref.make(HashMap.empty<number, DXLinkClient>())

      const get = (sessionId: number) => Effect.map(Ref.get(clients), HashMap.get(sessionId))

      const call = Effect.fn('SessionClients.call')(function* (
        sessionId: number,
        act: (client: DXLinkClient) => void
      ): Effect.fn.Return<void, SessionClientNotFound | ClientCallError> {
        const maybeClient = yield* get(sessionId)
        if (Option.isNone(maybeClient)) {
          return yield* new SessionClientNotFound({ sessionId })
        }
        yield* Effect.try({
          try: () => act(maybeClient.value),
          catch: (cause) => new ClientCallError({ cause }),
        })
      })

      return SessionClients.of({
        register: (sessionId, client) => Ref.update(clients, HashMap.set(sessionId, client)),
        unregister: (sessionId) => Ref.update(clients, HashMap.remove(sessionId)),
        get,
        call,
      })
    })
  )
}

/**
 * The client of one session, built when the Layer is built and closed when it is released.
 *
 * A debug console deliberately limits reconnection to one attempt and logs at DEBUG: what
 * the protocol does is the thing being looked at.
 */
export const makeClientLayer = (
  sessionId: number,
  params: ClientParams
): Layer.Layer<DxLinkClient, ClientBuildError, SessionClients> =>
  Layer.effect(
    DxLinkClient,
    Effect.gen(function* () {
      const clients = yield* SessionClients
      const client = yield* Effect.acquireRelease(
        Effect.try({
          try: () => {
            const created = new DXLinkWebSocketClient({
              keepaliveInterval: params.keepaliveInterval,
              keepaliveTimeout: params.keepaliveTimeout,
              acceptKeepaliveTimeout: params.acceptKeepaliveTimeout,
              logLevel: DXLinkLogLevel.DEBUG,
              maxReconnectAttempts: 1,
            })
            created.connect(params.url)

            return created
          },
          catch: (cause) => new ClientBuildError({ cause }),
        }),
        (created) =>
          Effect.sync(() => {
            created.close()
          })
      )
      yield* Effect.acquireRelease(clients.register(sessionId, client), () =>
        clients.unregister(sessionId)
      )

      return client
    })
  )
