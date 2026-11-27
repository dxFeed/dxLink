import { Context, Effect, Layer, MutableHashMap, type Option } from 'effect'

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
  '@dxfeed/dxlink-console-foldkit-core/DxLinkClient'
) {}

/** The service a Command, a Subscription or a component requires in order to read {@link DxLinkClient}. */
export type DxLinkClientService = DxLinkClient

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
  }>
>()('@dxfeed/dxlink-console-foldkit-core/SessionClients') {
  static readonly layer = Layer.sync(SessionClients, () => {
    const clients = MutableHashMap.empty<number, DXLinkClient>()

    return {
      register: (sessionId, client) =>
        Effect.sync(() => {
          MutableHashMap.set(clients, sessionId, client)
        }),
      unregister: (sessionId) =>
        Effect.sync(() => {
          MutableHashMap.remove(clients, sessionId)
        }),
      get: (sessionId) => Effect.sync(() => MutableHashMap.get(clients, sessionId)),
    }
  })
}

const describeFailure = (cause: unknown): string =>
  cause instanceof Error ? cause.message : 'Failed to create client'

/**
 * The client of one session, built when the Layer is built and closed when it is released.
 *
 * A debug console deliberately limits reconnection to one attempt and logs at DEBUG: what
 * the protocol does is the thing being looked at.
 */
export const makeClientLayer = (
  sessionId: number,
  params: ClientParams
): Layer.Layer<DxLinkClient, string, SessionClients> =>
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
          catch: describeFailure,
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
