import { assert, it } from '@effect/vitest'
import { Effect, Layer, Redacted } from 'effect'

import { DXLinkWebSocketClient } from '@dxfeed/dxlink-api'

import { SessionClients } from './client'
import { ReconnectClient, SetAuthToken } from './console'
import { formatLocalTime } from './domain/error'
import { ConsoleMessage } from './model'

/** A client that never connects and records what the console asks of it. */
const makeClient = () => {
  const calls: Array<string> = []
  const client = new DXLinkWebSocketClient()
  client.reconnect = () => {
    calls.push('reconnect')
  }
  client.setAuthToken = (token) => {
    if (token === 'rejected') {
      throw new Error('token rejected')
    }
    calls.push(`token ${token}`)
  }

  return { client, calls }
}

it.layer(
  Layer.mergeAll(ReconnectClient.layer, SetAuthToken.layer).pipe(
    Layer.provideMerge(SessionClients.layer)
  ),
  { buildPerTest: true }
)('console Commands', (it) => {
  it.effect('reach the client of the session through SessionClients', () =>
    Effect.gen(function* () {
      const { client, calls } = makeClient()
      yield* (yield* SessionClients).register(1, client)

      assert.deepStrictEqual(
        yield* ReconnectClient.make({ sessionId: 1 }).effect,
        ConsoleMessage.SucceededReconnectClient()
      )
      assert.deepStrictEqual(
        yield* SetAuthToken.make({ sessionId: 1, token: Redacted.make('secret') }).effect,
        ConsoleMessage.SucceededSetAuthToken()
      )
      assert.deepStrictEqual(calls, ['reconnect', 'token secret'])
    })
  )

  it.effect('report a session whose client is gone, stamped with the time', () =>
    Effect.gen(function* () {
      const clients = yield* SessionClients
      const { client } = makeClient()
      yield* clients.register(1, client)
      yield* clients.unregister(1)

      assert.deepStrictEqual(
        yield* ReconnectClient.make({ sessionId: 1 }).effect,
        ConsoleMessage.FailedReconnectClient({
          error: { type: 'CONSOLE', message: 'No connection is open.', time: formatLocalTime(0) },
        })
      )
    })
  )

  it.effect('report a client that throws with what it threw', () =>
    Effect.gen(function* () {
      const { client } = makeClient()
      yield* (yield* SessionClients).register(1, client)

      assert.deepStrictEqual(
        yield* SetAuthToken.make({ sessionId: 1, token: Redacted.make('rejected') }).effect,
        ConsoleMessage.FailedSetAuthToken({
          error: { type: 'CONSOLE', message: 'token rejected', time: formatLocalTime(0) },
        })
      )
    })
  )
})
