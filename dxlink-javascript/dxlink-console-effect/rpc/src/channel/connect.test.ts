import { assert, describe, it } from '@effect/vitest'
import { Effect, Exit, Fiber, Option, Schema, Scope } from 'effect'
import { TestClock } from 'effect/testing'

import { type CallEvent, unknownFailure } from '../call'
import type { Config } from '../request'
import { REGISTRY_NOT_RETAINED, RpcHandles } from '../service'
import { loadRegistry, rpcTestLayer } from '../testing.fixture'
import {
  type CallChannel,
  type CallTransport,
  UNREADABLE_CONFIG,
  makeConnect,
  toMessages,
} from './connect'
import { RpcChannelMessage } from './message'

const channel = (channelId: string, registryId: number): CallChannel => {
  const config: Config = {
    registryId,
    serviceName: 'demo.v1.OrderService',
    methodLocalName: 'trade',
    methodName: 'Trade',
    modelLabel: 'STREAM_STREAM',
    isBidirectional: true,
    inputTypeName: 'demo.v1.Order',
    outputTypeName: 'demo.v1.Ack',
    requestJson: '{"symbol":"AAPL"}',
    requestTemplate: '{}',
  }

  return { channelId, maybeConfig: Option.some(config) }
}

/**
 * A transport that counts the calls started and stopped on it and lets a test speak for the
 * server through `report`. Starting or stopping fails when told to.
 */
const makeTransport = (
  behaviour: Readonly<{ startFails?: boolean; stopFails?: boolean; isConnected?: boolean }> = {}
) => {
  const log = { started: 0, stopped: 0 }
  const listeners: Array<(event: CallEvent) => void> = []
  const transport: CallTransport<string, never> = {
    client:
      behaviour.isConnected === false
        ? Effect.fail(unknownFailure('no connection'))
        : Effect.succeed('client'),
    start: (_client, _service, method, _request, onEvent) =>
      behaviour.startFails === true
        ? Effect.fail(unknownFailure('channel refused'))
        : Effect.sync(() => {
            log.started += 1
            listeners.push(onEvent)

            return {
              method,
              maybeSend: Option.none(),
              stop: Effect.suspend(() => {
                log.stopped += 1

                return behaviour.stopFails === true
                  ? Effect.ignore(Effect.fail('unsubscribe failed'))
                  : Effect.void
              }),
            }
          }),
  }

  return {
    transport,
    log,
    report: (event: CallEvent) => {
      listeners.forEach((listener) => {
        listener(event)
      })
    },
  }
}

/** Longer than one window of events, so what was reported has been emitted. */
const settle = TestClock.adjust('250 millis')

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))

describe('connect', () => {
  it.effect(
    'files the call while the scope is open, and stops and removes it when the scope closes',
    () =>
      Effect.gen(function* () {
        const { transport, log } = makeTransport()
        const messages: Array<RpcChannelMessage> = []
        const handles = yield* RpcHandles
        const registryId = yield* loadRegistry
        const scope = yield* Scope.make()

        yield* Effect.forkIn(
          Effect.scoped(
            makeConnect(transport)(channel('1', registryId), (message) => {
              messages.push(message)
            })
          ),
          scope,
          { startImmediately: true }
        )
        const whileConnected = yield* handles.get('1')
        const stoppedWhileConnected = log.stopped
        yield* Scope.close(scope, Exit.void)

        assert.isTrue(Option.isSome(whileConnected))
        assert.strictEqual(stoppedWhileConnected, 0)
        assert.deepStrictEqual(yield* handles.get('1'), Option.none())
        assert.deepStrictEqual(log, { started: 1, stopped: 1 })
        assert.strictEqual(messages.length, 1)
        const [opened] = messages
        assert.isTrue(opened?._tag === 'SucceededOpenCall')
        assert.deepStrictEqual(
          opened?._tag === 'SucceededOpenCall' ? decodeJson(opened.sent.json) : undefined,
          { symbol: 'AAPL' }
        )
      }).pipe(Effect.provide(rpcTestLayer))
  )

  it.effect.each(['Ended', 'Failed'] as const)(
    'releases the call after its final batch: %s',
    (tag) =>
      Effect.scoped(
        Effect.gen(function* () {
          const { transport, report, log } = makeTransport()
          const messages: Array<RpcChannelMessage> = []
          const registryId = yield* loadRegistry
          const handles = yield* RpcHandles
          const worker = yield* Effect.forkScoped(
            Effect.scoped(
              makeConnect(transport)(channel('1', registryId), (message) => {
                messages.push(message)
              })
            ),
            { startImmediately: true }
          )
          report({ _tag: 'Response', json: 'last' })
          report(
            tag === 'Ended'
              ? { _tag: 'Ended' }
              : { _tag: 'Failed', type: 'ERROR', message: 'failed' }
          )
          yield* Fiber.join(worker)

          assert.deepStrictEqual(
            messages.map((message) => message._tag),
            ['SucceededOpenCall', 'ReceivedResponses', tag === 'Ended' ? 'EndedCall' : 'FailedCall']
          )
          assert.deepStrictEqual(yield* handles.get('1'), Option.none())
          assert.strictEqual(log.stopped, 1)
        })
      ).pipe(Effect.provide(rpcTestLayer))
  )

  it.effect('a stop that fails still removes the call, and closing the scope succeeds', () =>
    Effect.gen(function* () {
      const { transport, log } = makeTransport({ stopFails: true })
      const handles = yield* RpcHandles
      const registryId = yield* loadRegistry
      const scope = yield* Scope.make()

      yield* Effect.forkIn(
        Effect.scoped(makeConnect(transport)(channel('1', registryId), () => undefined)),
        scope,
        { startImmediately: true }
      )
      const closed = yield* Effect.exit(Scope.close(scope, Exit.void))

      assert.isTrue(Exit.isSuccess(closed))
      assert.deepStrictEqual(yield* handles.get('1'), Option.none())
      assert.strictEqual(log.stopped, 1)
    }).pipe(Effect.provide(rpcTestLayer))
  )

  it.effect(
    'a registry that is not retained is reported as a failed open, and no call is started',
    () =>
      Effect.gen(function* () {
        const { transport, log } = makeTransport()
        const messages: Array<RpcChannelMessage> = []
        const handles = yield* RpcHandles
        yield* loadRegistry

        yield* Effect.scoped(
          makeConnect(transport)(channel('1', 42), (message) => {
            messages.push(message)
          })
        )

        assert.strictEqual(messages.length, 1)
        assert.deepInclude(messages[0]?._tag === 'FailedOpenCall' ? messages[0].error : {}, {
          type: 'UNKNOWN',
          message: REGISTRY_NOT_RETAINED,
        })
        assert.strictEqual(log.started, 0)
        assert.deepStrictEqual(yield* handles.get('1'), Option.none())
      }).pipe(Effect.provide(rpcTestLayer))
  )

  it.effect('a config that could not be read is reported as a failed open', () =>
    Effect.gen(function* () {
      const { transport, log } = makeTransport()
      const messages: Array<RpcChannelMessage> = []

      yield* Effect.scoped(
        makeConnect(transport)({ channelId: '1', maybeConfig: Option.none() }, (message) => {
          messages.push(message)
        })
      )

      assert.strictEqual(messages.length, 1)
      assert.deepInclude(messages[0]?._tag === 'FailedOpenCall' ? messages[0].error : {}, {
        type: 'UNKNOWN',
        message: UNREADABLE_CONFIG,
      })
      assert.strictEqual(log.started, 0)
    }).pipe(Effect.provide(rpcTestLayer))
  )

  it.effect(
    'a call that cannot be started is reported as a failed open, and nothing is filed',
    () =>
      Effect.gen(function* () {
        const refusing = makeTransport({ startFails: true })
        const disconnected = makeTransport({ isConnected: false })
        const messages: Array<RpcChannelMessage> = []
        const handles = yield* RpcHandles
        const registryId = yield* loadRegistry
        const scope = yield* Scope.make()
        const emit = (message: RpcChannelMessage) => {
          messages.push(message)
        }

        yield* Scope.provide(makeConnect(refusing.transport)(channel('1', registryId), emit), scope)
        yield* Scope.provide(
          makeConnect(disconnected.transport)(channel('2', registryId), emit),
          scope
        )
        const whileConnected = [yield* handles.get('1'), yield* handles.get('2')]
        yield* Scope.close(scope, Exit.void)

        assert.deepStrictEqual(
          messages.map((message) =>
            message._tag === 'FailedOpenCall' ? [message.error.type, message.error.message] : []
          ),
          [
            ['UNKNOWN', 'channel refused'],
            ['UNKNOWN', 'no connection'],
          ]
        )
        assert.deepStrictEqual(whileConnected, [Option.none(), Option.none()])
        assert.strictEqual(disconnected.log.started, 0)
      }).pipe(Effect.provide(rpcTestLayer))
  )

  it.effect(
    'what the call reports is emitted in windows, and nothing is emitted once the scope closed',
    () =>
      Effect.gen(function* () {
        const { transport, report } = makeTransport()
        const messages: Array<RpcChannelMessage> = []
        const registryId = yield* loadRegistry
        const scope = yield* Scope.make()

        yield* Effect.forkIn(
          Effect.scoped(
            makeConnect(transport)(channel('1', registryId), (message) => {
              messages.push(message)
            })
          ),
          scope,
          { startImmediately: true }
        )
        report({ _tag: 'Response', json: 'a' })
        report({ _tag: 'Response', json: 'b' })
        report({ _tag: 'Failed', type: 'TIMEOUT', message: 'late' })
        yield* settle
        yield* Scope.close(scope, Exit.void)
        report({ _tag: 'Response', json: 'c' })
        yield* settle

        assert.deepStrictEqual(
          messages.map((message) => message._tag),
          ['SucceededOpenCall', 'ReceivedResponses', 'FailedCall']
        )
        assert.deepStrictEqual(
          messages[1]?._tag === 'ReceivedResponses'
            ? messages[1].responses.map(({ json }) => json)
            : [],
          ['a', 'b']
        )
        assert.deepInclude(messages[2]?._tag === 'FailedCall' ? messages[2].error : {}, {
          type: 'TIMEOUT',
          message: 'late',
        })
      }).pipe(Effect.provide(rpcTestLayer))
  )
})

describe('toMessages', () => {
  it('one window of events becomes ordered Messages, consecutive responses merged', () => {
    assert.deepStrictEqual(
      toMessages(
        [
          { _tag: 'Response', json: 'a' },
          { _tag: 'Response', json: 'b' },
          { _tag: 'Failed', type: 'TIMEOUT', message: 'late' },
          { _tag: 'Response', json: 'c' },
          { _tag: 'Ended' },
        ],
        '10:02'
      ),
      [
        RpcChannelMessage.ReceivedResponses({
          responses: [
            { time: '10:02', json: 'a' },
            { time: '10:02', json: 'b' },
          ],
        }),
        RpcChannelMessage.FailedCall({
          error: { type: 'TIMEOUT', message: 'late', time: '10:02' },
        }),
        RpcChannelMessage.ReceivedResponses({ responses: [{ time: '10:02', json: 'c' }] }),
        RpcChannelMessage.EndedCall(),
      ]
    )
  })
})
