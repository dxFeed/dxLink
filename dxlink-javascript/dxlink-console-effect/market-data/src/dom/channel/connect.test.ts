import { describe, expect, it } from '@effect/vitest'
import { Effect, Exit, Layer, Option, Queue, Scope } from 'effect'
import { TestClock } from 'effect/testing'

import {
  type DXLinkChannel,
  type DXLinkChannelMessage,
  type DXLinkChannelMessageListener,
  DXLinkChannelState,
  type DXLinkChannelStateChangeListener,
  type DXLinkError,
  type DXLinkErrorListener,
  DXLinkWebSocketClient,
} from '@dxfeed/dxlink-api'
import { DxLinkClient } from '@dxfeed/dxlink-console-effect-core'

import { DomHandles } from '../service'
import { ConfigureDomChannel } from './command'
import {
  DomEvent,
  acquireHandle,
  coalesceSnapshots,
  connect,
  connectWith,
  forwardEvents,
} from './connect'
import { DomChannelMessage as Message } from './message'

const snapshotEvent = (time: number) =>
  DomEvent.Snapshot({ snapshot: { time, bids: [], asks: [] } })

const snapshotMessage = (time: number) =>
  Message.ReceivedSnapshot({ snapshot: { time, bids: [], asks: [] } })

const config = { symbol: 'AAPL', source: 'ntv, glbx', feed: '', space: '' }

const channelTarget = { channelId: '7', config }

/** Longer than one batching window, so everything offered before it has been emitted. */
const settle = TestClock.adjust('250 millis')

const run = <A>(effect: Effect.Effect<A, never, DomHandles>): Effect.Effect<A> =>
  Effect.provide(effect, DomHandles.layer)

/**
 * The server's end of one protocol channel, with no connection behind it: it keeps the
 * listeners the client's end attached, so a test can speak for the server and see what is
 * still listening.
 *
 * `rejectsConsoleListener` lets the client's own error listener attach, which it does while
 * the channel is constructed, and throws on the next one: the one the console attaches.
 */
const makeServer = (
  options: Readonly<{ rejectsConsoleListener: boolean }> = { rejectsConsoleListener: false }
) => {
  const messageListeners = new Set<DXLinkChannelMessageListener>()
  const stateListeners = new Set<DXLinkChannelStateChangeListener>()
  const errorListeners = new Set<DXLinkErrorListener>()
  const opened: Array<Readonly<{ service: string; parameters: Record<string, unknown> }>> = []
  const closes: Array<string> = []
  const sent: Array<DXLinkChannelMessage> = []
  let state = DXLinkChannelState.REQUESTED

  const makeChannel = (service: string, parameters: Record<string, unknown>): DXLinkChannel => ({
    id: 3,
    service,
    parameters,
    send: (message) => {
      sent.push(message)
    },
    addMessageListener: (listener) => {
      messageListeners.add(listener)
    },
    removeMessageListener: (listener) => {
      messageListeners.delete(listener)
    },
    getState: () => state,
    addStateChangeListener: (listener) => {
      stateListeners.add(listener)
    },
    removeStateChangeListener: (listener) => {
      stateListeners.delete(listener)
    },
    addErrorListener: (listener) => {
      if (options.rejectsConsoleListener && errorListeners.size > 0) {
        throw new Error('cannot listen')
      }
      errorListeners.add(listener)
    },
    removeErrorListener: (listener) => {
      errorListeners.delete(listener)
    },
    close: () => {
      closes.push('closed')
    },
  })

  const client = new DXLinkWebSocketClient()
  client.openChannel = (service, parameters) => {
    opened.push({ service, parameters })

    return makeChannel(service, parameters)
  }

  return {
    client,
    opened,
    closes,
    sent,
    send: (message: DXLinkChannelMessage) => {
      messageListeners.forEach((listener) => listener(message))
    },
    changeState: (next: DXLinkChannelState) => {
      const previous = state
      state = next
      stateListeners.forEach((listener) => listener(next, previous))
    },
    fail: (error: DXLinkError) => {
      errorListeners.forEach((listener) => listener(error))
    },
  }
}

const snapshotFromServer = (time: number): DXLinkChannelMessage => ({
  type: 'DOM_SNAPSHOT',
  time,
  bids: [{ price: time, size: 1 }],
  asks: [],
})

/** Run the live side of the channel in a scope the test closes itself. */
const connected = <A, R = never>(
  server: ReturnType<typeof makeServer>,
  emitted: Array<Message>,
  whileConnected: (scope: Scope.Closeable) => Effect.Effect<A, never, R>
): Effect.Effect<A, never, DomHandles | R> =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    yield* Effect.forkIn(
      Effect.scoped(
        connectWith(server.client, channelTarget, (message) => {
          emitted.push(message)
        })
      ),
      scope,
      { startImmediately: true }
    )
    const result = yield* whileConnected(scope)
    yield* Scope.close(scope, Exit.void)

    return result
  })

describe('coalesceSnapshots', () => {
  it('keeps only the latest snapshot', () => {
    expect(coalesceSnapshots([snapshotEvent(10), snapshotEvent(11), snapshotEvent(12)])).toEqual([
      snapshotEvent(12),
    ])
  })

  it('everything that is not a snapshot keeps its place', () => {
    const opened = DomEvent.ChangedState({ channelState: DXLinkChannelState.OPENED })
    const failed = DomEvent.Failed({ type: 'BAD_ACTION', message: 'no' })

    expect(coalesceSnapshots([opened, snapshotEvent(10), failed, snapshotEvent(11)])).toEqual([
      opened,
      failed,
      snapshotEvent(11),
    ])
  })
})

describe('forwardEvents', () => {
  it.effect(
    'one window of events is emitted once, with the latest snapshot and stamped errors',
    () =>
      Effect.gen(function* () {
        const emitted: Array<Message> = []

        yield* Effect.scoped(
          Effect.gen(function* () {
            const events = yield* Queue.unbounded<DomEvent>()
            yield* Effect.forkScoped(
              forwardEvents(events, (message) => {
                emitted.push(message)
              })
            )

            yield* Queue.offerAll(events, [
              snapshotEvent(1),
              DomEvent.ChangedState({ channelState: DXLinkChannelState.OPENED }),
              snapshotEvent(2),
              DomEvent.Failed({ type: 'BAD_ACTION', message: 'no' }),
              snapshotEvent(3),
            ])
            expect(emitted).toEqual([])
            yield* settle
          })
        )

        expect(emitted).toEqual([
          Message.ChangedChannelState({ channelState: DXLinkChannelState.OPENED }),
          {
            _tag: 'ReportedChannelError',
            error: { type: 'BAD_ACTION', message: 'no', time: expect.any(String) },
          },
          snapshotMessage(3),
        ])
      })
  )

  it.effect('snapshots of separate windows are each emitted', () =>
    Effect.gen(function* () {
      const emitted: Array<Message> = []

      yield* Effect.scoped(
        Effect.gen(function* () {
          const events = yield* Queue.unbounded<DomEvent>()
          yield* Effect.forkScoped(
            forwardEvents(events, (message) => {
              emitted.push(message)
            })
          )

          yield* Queue.offer(events, snapshotEvent(1))
          yield* settle
          yield* Queue.offer(events, snapshotEvent(2))
          yield* settle
        })
      )

      expect(emitted).toEqual([snapshotMessage(1), snapshotMessage(2)])
    })
  )
})

describe('acquireHandle', () => {
  it.effect('an open that fails registers nothing and leaves nothing to release', () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const handles = yield* DomHandles
          const exit = yield* Effect.exit(
            Effect.scoped(acquireHandle(handles, '7', Effect.fail('no channel')))
          )

          return { exit, maybeHandle: yield* handles.get('7') }
        })
      )

      expect(result.exit).toEqual(Exit.fail('no channel'))
      expect(result.maybeHandle).toEqual(Option.none())
    })
  )
})

describe('connectWith', () => {
  it.effect('opens the channel the card asks for and reports what it opened', () =>
    Effect.gen(function* () {
      const server = makeServer()
      const emitted: Array<Message> = []

      yield* run(connected(server, emitted, () => Effect.void))

      expect(server.opened).toEqual([
        {
          service: 'DOM',
          parameters: {
            symbol: 'AAPL',
            sources: ['ntv', 'glbx'],
            space: undefined,
            feed: undefined,
          },
        },
      ])
      expect(emitted).toEqual([
        Message.SucceededOpenDomChannel({
          protocolChannelId: 3,
          parameters: { symbol: 'AAPL', sources: 'ntv, glbx' },
          channelState: DXLinkChannelState.REQUESTED,
          applied: {
            maybeAggregationPeriod: Option.none(),
            maybeDepthLimit: Option.none(),
            dataFormat: 'FULL',
            orderFields: [],
          },
        }),
      ])
    })
  )

  it.effect('the handle is registered while connected and gone once the scope closes', () =>
    Effect.gen(function* () {
      const server = makeServer()

      const result = yield* run(
        Effect.gen(function* () {
          const handles = yield* DomHandles
          const whileConnected = yield* connected(server, [], () =>
            Effect.gen(function* () {
              const maybeHandle = yield* handles.get('7')

              return { maybeHandle, closes: server.closes.length }
            })
          )

          return { whileConnected, afterwards: yield* handles.get('7') }
        })
      )

      expect(Option.isSome(result.whileConnected.maybeHandle)).toBe(true)
      expect(result.whileConnected.closes).toBe(0)
      expect(result.afterwards).toEqual(Option.none())
      expect(server.closes).toEqual(['closed'])
    })
  )

  it.effect('snapshots the server sends within one window reach the Model as the latest one', () =>
    Effect.gen(function* () {
      const server = makeServer()
      const emitted: Array<Message> = []

      yield* run(
        connected(server, emitted, () =>
          Effect.gen(function* () {
            yield* Effect.sync(() => {
              server.send(snapshotFromServer(1))
              server.send(snapshotFromServer(2))
              server.changeState(DXLinkChannelState.OPENED)
              server.fail({ type: 'BAD_ACTION', message: 'no' })
              server.send(snapshotFromServer(3))
            })
            yield* settle
          })
        )
      )

      expect(emitted.map((message) => message._tag)).toEqual([
        'SucceededOpenDomChannel',
        'ChangedChannelState',
        'ReportedChannelError',
        'ReceivedSnapshot',
      ])
      expect(emitted[3]).toEqual(
        Message.ReceivedSnapshot({
          snapshot: { time: 3, bids: [{ price: 3, maybeSize: Option.some(1) }], asks: [] },
        })
      )
    })
  )

  it.effect('nothing the server sends after the scope closed is emitted', () =>
    Effect.gen(function* () {
      const server = makeServer()
      const emitted: Array<Message> = []

      yield* run(
        Effect.gen(function* () {
          yield* connected(server, emitted, () => Effect.void)
          yield* Effect.sync(() => {
            server.send(snapshotFromServer(1))
            server.changeState(DXLinkChannelState.OPENED)
            server.fail({ type: 'BAD_ACTION', message: 'no' })
          })
          yield* settle
        })
      )

      expect(emitted.map((message) => message._tag)).toEqual(['SucceededOpenDomChannel'])
    })
  )

  it.effect(
    'a channel that cannot be listened to is closed at once and reported as a failed open',
    () =>
      Effect.gen(function* () {
        const server = makeServer({ rejectsConsoleListener: true })
        const emitted: Array<Message> = []

        const result = yield* run(
          Effect.gen(function* () {
            const handles = yield* DomHandles

            return yield* connected(server, emitted, () =>
              Effect.gen(function* () {
                const maybeHandle = yield* handles.get('7')

                return { maybeHandle, closes: server.closes.length }
              })
            )
          })
        )

        expect(emitted).toEqual([
          {
            _tag: 'FailedOpenDomChannel',
            error: { type: 'UNKNOWN', message: 'cannot listen', time: expect.any(String) },
          },
        ])
        expect(result.maybeHandle).toEqual(Option.none())
        expect(result.closes).toBe(1)
        expect(server.closes).toEqual(['closed'])
      })
  )

  it.effect('a channel the client refuses to open is reported as a failed open', () =>
    Effect.gen(function* () {
      const server = makeServer()
      server.client.openChannel = () => {
        throw new Error('not connected')
      }
      const emitted: Array<Message> = []

      yield* run(connected(server, emitted, () => Effect.void))

      expect(emitted).toEqual([
        {
          _tag: 'FailedOpenDomChannel',
          error: { type: 'UNKNOWN', message: 'not connected', time: expect.any(String) },
        },
      ])
      expect(server.closes).toEqual([])
    })
  )
})

describe('connect', () => {
  it.effect('opens the channel on the session client', () =>
    Effect.gen(function* () {
      const server = makeServer()
      const emitted: Array<Message> = []

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(
            connect({ channelId: '7', maybeConfig: Option.some(config) }, (message) => {
              emitted.push(message)
            }),
            { startImmediately: true }
          )
          yield* Effect.yieldNow
        })
      ).pipe(
        Effect.provide(Layer.merge(DomHandles.layer, Layer.succeed(DxLinkClient, server.client)))
      )

      expect(server.opened.map((channel) => channel.service)).toEqual(['DOM'])
      expect(emitted.map((message) => message._tag)).toEqual(['SucceededOpenDomChannel'])
    })
  )

  it.effect('a card whose config could not be read reports a failed open and opens nothing', () =>
    Effect.gen(function* () {
      const server = makeServer()
      const emitted: Array<Message> = []

      yield* Effect.scoped(
        connect({ channelId: '7', maybeConfig: Option.none() }, (message) => {
          emitted.push(message)
        })
      ).pipe(
        Effect.provide(Layer.merge(DomHandles.layer, Layer.succeed(DxLinkClient, server.client)))
      )

      expect(emitted).toEqual([
        {
          _tag: 'FailedOpenDomChannel',
          error: {
            type: 'UNKNOWN',
            message: 'The configuration of this DOM channel could not be read',
            time: expect.any(String),
          },
        },
      ])
      expect(server.opened).toEqual([])
    })
  )
})

describe('ConfigureDomChannel', () => {
  const runConfigure = <A>(effect: Effect.Effect<A, never, DomHandles | ConfigureDomChannel>) =>
    Effect.provide(effect, ConfigureDomChannel.layer.pipe(Layer.provideMerge(DomHandles.layer)))

  const args = {
    channelId: '7',
    maybeAggregationPeriod: Option.some(0),
    maybeDepthLimit: Option.none(),
    maybeOrderFields: Option.some(['price', 'time']),
  }

  it.effect('asks the live channel of the card for what was typed, leaving blanks out', () =>
    Effect.gen(function* () {
      const server = makeServer()

      const result = yield* runConfigure(
        connected(server, [], () =>
          Effect.gen(function* () {
            yield* Effect.sync(() => server.changeState(DXLinkChannelState.OPENED))
            server.sent.length = 0

            return yield* ConfigureDomChannel.make(args).effect
          })
        )
      )

      expect(result).toEqual(Message.SucceededConfigureDomChannel())
      expect(server.sent).toEqual([
        { type: 'DOM_SETUP', acceptAggregationPeriod: 0, acceptOrderFields: ['price', 'time'] },
      ])
    })
  )

  it.effect('a card with no live channel cannot be configured', () =>
    Effect.gen(function* () {
      const result = yield* runConfigure(ConfigureDomChannel.make(args).effect)

      expect(result).toEqual({
        _tag: 'FailedConfigureDomChannel',
        error: {
          type: 'UNKNOWN',
          message: 'DOM channel is not open, so it cannot be configured',
          time: expect.any(String),
        },
      })
    })
  )
})
