import { Deferred, Effect, Fiber, Option, Queue, Stream, SubscriptionRef } from 'effect'
import { describe, expect, test } from 'vitest'

import type { RegisteredChannelPlugin } from './channel/plugin'
import { emptyErrorLog } from './domain/error'
import { echoPlugin } from './echoPlugin.fixture'
import type { Message as ConsoleMessage } from './message'
import type { OpenChannel } from './model'
import { streamChannels } from './subscription'

const channel = (id: string): OpenChannel => ({
  id,
  kind: 'echo',
  model: { channelId: id, text: id, isClosed: false, errorLog: emptyErrorLog() },
})

/** The echo plugin with a live side that records when it is connected and released. */
const recordingPlugin = (log: Array<string>): RegisteredChannelPlugin => ({
  ...echoPlugin,
  connect: (model, emit) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const id = echoPlugin
          .summarize(model)
          .pipe((summary) => (summary._tag === 'Some' ? summary.value.subtitle : '?'))
        log.push(`open ${id}`)
        emit({ _tag: 'UpdatedText', value: `hello from ${id}` })

        return id
      }),
      (id) => Effect.sync(() => log.push(`close ${id}`))
    ).pipe(Effect.andThen(Effect.never)),
})

const settle = Effect.sleep('120 millis')

describe('streamChannels', () => {
  test('connects open cards, releases closed ones, and releases the rest with the session', async () => {
    const log: Array<string> = []
    const messages: Array<unknown> = []

    await Effect.runPromise(
      Effect.gen(function* () {
        const wanted = yield* SubscriptionRef.make([channel('1')])
        const fiber = yield* Effect.forkChild(
          Stream.runForEach(
            streamChannels([recordingPlugin(log)], SubscriptionRef.changes(wanted)),
            (message) => Effect.sync(() => messages.push(message))
          )
        )

        yield* settle
        expect(log).toEqual(['open 1'])

        yield* SubscriptionRef.set(wanted, [channel('1'), channel('2')])
        yield* settle
        expect(log).toEqual(['open 1', 'open 2'])

        yield* SubscriptionRef.set(wanted, [channel('2')])
        yield* settle
        expect(log).toEqual(['open 1', 'open 2', 'close 1'])

        yield* Fiber.interrupt(fiber)
        expect(log).toEqual(['open 1', 'open 2', 'close 1', 'close 2'])
      })
    )

    expect(messages).toEqual([
      {
        _tag: 'GotChannelMessage',
        channelId: '1',
        message: { _tag: 'UpdatedText', value: 'hello from 1' },
      },
      {
        _tag: 'GotChannelMessage',
        channelId: '2',
        message: { _tag: 'UpdatedText', value: 'hello from 2' },
      },
    ])
  })

  test('a card of a kind no plugin provides is left unconnected', async () => {
    const log: Array<string> = []

    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          Stream.runDrain(
            streamChannels(
              [recordingPlugin(log)],
              Stream.make([{ ...channel('1'), kind: 'other' }])
            )
          )
        )
        yield* settle
        yield* Fiber.interrupt(fiber)
      })
    )

    expect(log).toEqual([])
  })
})

test('a connector defect releases its resources and reports the affected card once', async () => {
  const released: Array<string> = []
  const messages: Array<unknown> = []
  const plugin = {
    ...echoPlugin,
    connect: () =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.sync(() => released.push('closed')))
        return yield* Effect.die(new Error('connector exploded'))
      }),
  }
  await Effect.runPromise(
    Effect.gen(function* () {
      const runner = yield* Effect.forkChild(
        Stream.runForEach(
          streamChannels([plugin], Stream.concat(Stream.make([channel('1')]), Stream.never)),
          (message) => Effect.sync(() => messages.push(message))
        )
      )
      yield* settle
      expect(released).toEqual(['closed'])
      expect(messages).toEqual([
        expect.objectContaining({
          _tag: 'FailedChannelConnector',
          channelId: '1',
          error: expect.objectContaining({
            message: expect.stringContaining('connector exploded'),
          }),
        }),
      ])
      yield* Fiber.interrupt(runner)
    })
  )
})

test('a running forwarder defect releases only its card and reports the cause', async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const membership = yield* SubscriptionRef.make<ReadonlyArray<OpenChannel>>([channel('1')])
        const events = yield* Queue.unbounded<string>()
        const failForwarder = yield* Deferred.make<void>()
        const messages = yield* Queue.unbounded<ConsoleMessage>()
        const plugin: RegisteredChannelPlugin = {
          ...echoPlugin,
          connect: (model) =>
            Effect.gen(function* () {
              const id = echoPlugin.summarize(model).pipe(
                Option.map((summary) => summary.subtitle),
                Option.getOrThrow
              )
              yield* Effect.addFinalizer(() => Queue.offer(events, 'closed ' + id))
              yield* Queue.offer(events, 'started ' + id)
              if (id === '2') {
                yield* Deferred.await(failForwarder)
                return yield* Effect.die('forwarder failed')
              }
              return yield* Effect.never
            }),
        }
        yield* Effect.forkScoped(
          Stream.runForEach(
            streamChannels([plugin], SubscriptionRef.changes(membership)),
            (message) => Queue.offer(messages, message)
          )
        )
        expect(yield* Queue.take(events)).toBe('started 1')
        yield* SubscriptionRef.set(membership, [channel('1'), channel('2')])
        expect(yield* Queue.take(events)).toBe('started 2')
        yield* Deferred.succeed(failForwarder, undefined)
        expect(yield* Queue.take(events)).toBe('closed 2')
        expect(yield* Queue.take(messages)).toMatchObject({
          _tag: 'FailedChannelConnector',
          channelId: '2',
          error: { message: expect.stringContaining('forwarder failed') },
        })
        yield* SubscriptionRef.set(membership, [])
        expect(yield* Queue.take(events)).toBe('closed 1')
      })
    )
  )
})
