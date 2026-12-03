import { assert, it } from '@effect/vitest'
import { Effect, Layer, Redacted } from 'effect'

import { DXLinkWebSocketClient } from '@dxfeed/dxlink-api'

import { AuthFormMessage, SetAuthToken } from './authForm'
import { DxLinkClient } from './client'
import { formatLocalTime } from './domain/error'
import { ReconnectClient, SessionMessage } from './session'

/** A client that never connects and records what the session asks of it. */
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

const commandsFor = (client: DXLinkWebSocketClient) =>
  Layer.mergeAll(ReconnectClient.layer, SetAuthToken.layer).pipe(
    Layer.provide(Layer.succeed(DxLinkClient, client))
  )

it.effect('session Commands reach the client of the session they run in', () => {
  const { client, calls } = makeClient()

  return Effect.gen(function* () {
    assert.deepStrictEqual(
      yield* ReconnectClient.make().effect,
      SessionMessage.SucceededReconnectClient()
    )
    assert.deepStrictEqual(
      yield* SetAuthToken.make({ token: Redacted.make('secret') }).effect,
      AuthFormMessage.SucceededSetAuthToken()
    )
    assert.deepStrictEqual(calls, ['reconnect', 'token secret'])
  }).pipe(Effect.provide(commandsFor(client)))
})

it.effect('a client that throws is reported with what it threw, stamped with the time', () => {
  const { client } = makeClient()

  return Effect.gen(function* () {
    assert.deepStrictEqual(
      yield* SetAuthToken.make({ token: Redacted.make('rejected') }).effect,
      AuthFormMessage.FailedSetAuthToken({
        error: { type: 'CONSOLE', message: 'token rejected', time: formatLocalTime(0) },
      })
    )
  }).pipe(Effect.provide(commandsFor(client)))
})
