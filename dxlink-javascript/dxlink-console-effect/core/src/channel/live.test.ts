import { assert, describe, it } from '@effect/vitest'
import { Deferred, Effect, Fiber, Queue, Stream } from 'effect'

import type { ReportedError } from '../domain/error'
import { LIVE_BUFFER_SIZE, channelLive } from './live'
import type { ChannelConnect } from './plugin'

type Message =
  Readonly<{ _tag: 'Said'; text: string }> | Readonly<{ _tag: 'Failed'; error: ReportedError }>

const onDefect = (error: ReportedError): Message => ({ _tag: 'Failed', error })

describe('channelLive', () => {
  it('is keyed by the card, so each card runs its own', () => {
    const live = channelLive({
      channelId: '7',
      channel: null,
      connect: () => Effect.void,
      onDefect,
    })
    assert.strictEqual(live.key, 'live:"7"')
  })

  it.effect('connects, forwards what the channel emits, and releases it when unlisted', () =>
    Effect.gen(function* () {
      const events = yield* Queue.unbounded<string>()
      const messages = yield* Queue.unbounded<Message>()
      const connect: ChannelConnect<string, Message> = (channel, emit) =>
        Effect.gen(function* () {
          yield* Effect.acquireRelease(Queue.offer(events, `open ${channel}`), () =>
            Queue.offer(events, `close ${channel}`)
          )
          emit({ _tag: 'Said', text: `hello from ${channel}` })
          return yield* Effect.never
        })
      const live = channelLive({ channelId: '1', channel: 'one', connect, onDefect })
      const fiber = yield* Effect.forkChild(
        Stream.runForEach(live.stream, (message) => Queue.offer(messages, message))
      )

      assert.strictEqual(yield* Queue.take(events), 'open one')
      assert.deepStrictEqual(yield* Queue.take(messages), { _tag: 'Said', text: 'hello from one' })
      yield* Fiber.interrupt(fiber)
      assert.strictEqual(yield* Queue.take(events), 'close one')
    })
  )

  it.effect('a connect that finishes releases what it acquired and ends', () =>
    Effect.gen(function* () {
      const released = yield* Deferred.make<void>()
      const connect: ChannelConnect<null, Message> = (_channel, emit) =>
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() => Deferred.succeed(released, undefined))
          emit({ _tag: 'Said', text: 'bye' })
        })
      const messages = yield* Stream.runCollect(
        channelLive({ channelId: '1', channel: null, connect, onDefect }).stream
      )

      assert.deepStrictEqual(messages, [{ _tag: 'Said', text: 'bye' }])
      assert.isTrue(yield* Deferred.isDone(released))
    })
  )

  it.effect('a connector defect releases its resources and is reported once, as a message', () =>
    Effect.gen(function* () {
      const released = yield* Deferred.make<void>()
      const connect: ChannelConnect<null, Message> = () =>
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() => Deferred.succeed(released, undefined))
          return yield* Effect.die(new Error('connector exploded'))
        })
      const messages = yield* Stream.runCollect(
        channelLive({ channelId: '3', channel: null, connect, onDefect }).stream
      )

      assert.isTrue(yield* Deferred.isDone(released))
      assert.strictEqual(messages.length, 1)
      const [message] = messages
      assert.isTrue(
        message !== undefined &&
          message._tag === 'Failed' &&
          message.error.type === 'CHANNEL_FAILED' &&
          message.error.message.startsWith('Channel 3: ') &&
          message.error.message.includes('connector exploded')
      )
    })
  )

  it.effect('a defect after the channel is running releases only its own card', () =>
    Effect.gen(function* () {
      const events = yield* Queue.unbounded<string>()
      const fail = yield* Deferred.make<void>()
      const connect: ChannelConnect<string, Message> = (channel) =>
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() => Queue.offer(events, `closed ${channel}`))
          yield* Queue.offer(events, `started ${channel}`)
          if (channel === 'two') {
            yield* Deferred.await(fail)
            return yield* Effect.die('forwarder failed')
          }
          return yield* Effect.never
        })
      const messages = yield* Queue.unbounded<Message>()
      const run = (channelId: string, channel: string) =>
        Effect.forkChild(
          Stream.runForEach(
            channelLive({ channelId, channel, connect, onDefect }).stream,
            (message) => Queue.offer(messages, message)
          )
        )
      const one = yield* run('1', 'one')
      assert.strictEqual(yield* Queue.take(events), 'started one')
      yield* run('2', 'two')
      assert.strictEqual(yield* Queue.take(events), 'started two')
      yield* Deferred.succeed(fail, undefined)
      assert.strictEqual(yield* Queue.take(events), 'closed two')
      const reported = yield* Queue.take(messages)
      assert.isTrue(
        reported._tag === 'Failed' && reported.error.message.includes('forwarder failed')
      )
      yield* Fiber.interrupt(one)
      assert.strictEqual(yield* Queue.take(events), 'closed one')
    })
  )

  it.effect('buffers a bounded number of messages, dropping the oldest', () =>
    Effect.gen(function* () {
      const total = LIVE_BUFFER_SIZE * 2
      const connect: ChannelConnect<null, Message> = (_channel, emit) =>
        Effect.sync(() => {
          for (let index = 0; index < total; index++) {
            emit({ _tag: 'Said', text: `${index}` })
          }
        })
      const messages = yield* Stream.runCollect(
        channelLive({ channelId: '1', channel: null, connect, onDefect }).stream
      )

      assert.strictEqual(messages.length, LIVE_BUFFER_SIZE)
      assert.deepStrictEqual(messages.at(-1), { _tag: 'Said', text: `${total - 1}` })
    })
  )
})
