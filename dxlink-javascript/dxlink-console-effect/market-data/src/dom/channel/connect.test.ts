import { describe, expect, it } from '@effect/vitest'
import { Effect, Exit, Layer, Option, Scope } from 'effect'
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

import { DomHandle } from '../service'
import { ConfigureDomChannel } from './command'
import {
  DomEvent,
  acquireHandle,
  coalesceSnapshots,
  connect,
  connectWith,
  forwardEvents,
  makeDomBuffer,
  mergeDomEvent,
} from './connect'
import { DomChannelMessage as Message } from './message'

const snapshotEvent = (time: number) =>
  DomEvent.Snapshot({ snapshot: { time, bids: [], asks: [] } })

const snapshotMessage = (time: number) =>
  Message.ReceivedSnapshot({ snapshot: { time, bids: [], asks: [] } })

const config = { symbol: 'AAPL', source: 'ntv, glbx', feed: '', space: '' }

/** Longer than one batching window, so everything offered before it has been emitted. */
const settle = TestClock.adjust('250 millis')

const run = <A>(effect: Effect.Effect<A, never, DomHandle>): Effect.Effect<A> =>
  Effect.provide(effect, DomHandle.layer)

/** Whether the card's slot holds a live channel. */
const slotHolds = Effect.gen(function* () {
  const slot = yield* DomHandle

  return Option.isSome(yield* slot.get)
})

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
): Effect.Effect<A, never, DomHandle | R> =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    yield* Effect.forkIn(
      Effect.scoped(
        connectWith(server.client, config, (message) => {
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
            const events = yield* makeDomBuffer
            yield* Effect.forkScoped(
              forwardEvents(events, (message) => {
                emitted.push(message)
              })
            )

            yield* Effect.sync(() => {
              events.offer(snapshotEvent(1))
              events.offer(DomEvent.ChangedState({ channelState: DXLinkChannelState.OPENED }))
              events.offer(snapshotEvent(2))
              events.offer(DomEvent.Failed({ type: 'BAD_ACTION', message: 'no' }))
              events.offer(snapshotEvent(3))
            })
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
          const events = yield* makeDomBuffer
          yield* Effect.forkScoped(
            forwardEvents(events, (message) => {
              emitted.push(message)
            })
          )

          yield* Effect.sync(() => events.offer(snapshotEvent(1)))
          yield* settle
          yield* Effect.sync(() => events.offer(snapshotEvent(2)))
          yield* settle
        })
      )

      expect(emitted).toEqual([snapshotMessage(1), snapshotMessage(2)])
    })
  )

  it.effect('nothing after the protocol closed the channel is emitted', () =>
    Effect.gen(function* () {
      const emitted: Array<Message> = []
      const closed = DomEvent.ChangedState({ channelState: DXLinkChannelState.CLOSED })

      yield* Effect.scoped(
        Effect.gen(function* () {
          const events = yield* makeDomBuffer
          yield* Effect.forkScoped(
            forwardEvents(events, (message) => {
              emitted.push(message)
            })
          )

          yield* Effect.sync(() => {
            events.offer(snapshotEvent(1))
            events.offer(closed)
            events.offer(snapshotEvent(2))
          })
          yield* settle
        })
      )

      expect(emitted).toEqual([
        snapshotMessage(1),
        Message.ChangedChannelState({ channelState: DXLinkChannelState.CLOSED }),
      ])
    })
  )
})

describe('mergeDomEvent', () => {
  it('a burst of snapshots waits as one book, the latest, while every other event keeps its order', () => {
    const opened = DomEvent.ChangedState({ channelState: DXLinkChannelState.OPENED })
    const failed = DomEvent.Failed({ type: 'BAD_ACTION', message: 'no' })
    const requested = DomEvent.ChangedState({ channelState: DXLinkChannelState.REQUESTED })
    const pending: Array<DomEvent> = []

    for (let time = 0; time < 5000; time++) {
      mergeDomEvent(pending, snapshotEvent(time))
      if (time === 10) {
        mergeDomEvent(pending, opened)
      }
      if (time === 20) {
        mergeDomEvent(pending, failed)
      }
      if (time === 4000) {
        mergeDomEvent(pending, requested)
      }
    }

    expect(pending).toEqual([opened, failed, requested, snapshotEvent(4999)])
  })
})

describe('acquireHandle', () => {
  it.effect('an open that fails registers nothing and leaves nothing to release', () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const exit = yield* Effect.exit(Effect.scoped(acquireHandle(Effect.fail('no channel'))))

          return { exit, isHeld: yield* slotHolds }
        })
      )

      expect(result.exit).toEqual(Exit.fail('no channel'))
      expect(result.isHeld).toBe(false)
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

  it.effect(
    "the channel is in the card's slot while connected and gone once the scope closes",
    () =>
      Effect.gen(function* () {
        const server = makeServer()

        const result = yield* run(
          Effect.gen(function* () {
            const whileConnected = yield* connected(server, [], () =>
              Effect.gen(function* () {
                return { isHeld: yield* slotHolds, closes: server.closes.length }
              })
            )

            return { whileConnected, afterwards: yield* slotHolds }
          })
        )

        expect(result.whileConnected.isHeld).toBe(true)
        expect(result.whileConnected.closes).toBe(0)
        expect(result.afterwards).toBe(false)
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
          connected(server, emitted, () =>
            Effect.gen(function* () {
              return { isHeld: yield* slotHolds, closes: server.closes.length }
            })
          )
        )

        expect(emitted).toEqual([
          {
            _tag: 'FailedOpenDomChannel',
            error: { type: 'UNKNOWN', message: 'cannot listen', time: expect.any(String) },
          },
        ])
        expect(result.isHeld).toBe(false)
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
            connect({ maybeConfig: Option.some(config) }, (message) => {
              emitted.push(message)
            }),
            { startImmediately: true }
          )
          yield* Effect.yieldNow
        })
      ).pipe(
        Effect.provide(Layer.merge(DomHandle.layer, Layer.succeed(DxLinkClient, server.client)))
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
        connect({ maybeConfig: Option.none() }, (message) => {
          emitted.push(message)
        })
      ).pipe(
        Effect.provide(Layer.merge(DomHandle.layer, Layer.succeed(DxLinkClient, server.client)))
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
  /** What one card provides: its slot, and the Command that reads it. */
  const cardLayer = ConfigureDomChannel.layer.pipe(Layer.provideMerge(DomHandle.layer))

  const runConfigure = <A>(effect: Effect.Effect<A, never, DomHandle | ConfigureDomChannel>) =>
    Effect.provide(effect, cardLayer)

  const args = {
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

  it.effect('two cards each configure the channel of their own card', () =>
    Effect.gen(function* () {
      const first = makeServer()
      const second = makeServer()

      yield* Effect.scoped(
        Effect.gen(function* () {
          // Each card builds its own slot and Command, as `{ local: true }` does per Channel.
          const firstCard = yield* Layer.build(Layer.fresh(cardLayer))
          const secondCard = yield* Layer.build(Layer.fresh(cardLayer))
          const connectIn = (
            server: ReturnType<typeof makeServer>,
            card: typeof firstCard,
            symbol: string
          ) =>
            Effect.forkScoped(
              Effect.scoped(connectWith(server.client, { ...config, symbol }, () => {})).pipe(
                Effect.provide(card)
              ),
              { startImmediately: true }
            )
          yield* connectIn(first, firstCard, 'AAPL')
          yield* connectIn(second, secondCard, 'MSFT')
          yield* Effect.sync(() => {
            first.changeState(DXLinkChannelState.OPENED)
            second.changeState(DXLinkChannelState.OPENED)
            first.sent.length = 0
            second.sent.length = 0
          })

          const result = yield* Effect.provide(ConfigureDomChannel.make(args).effect, secondCard)

          expect(result).toEqual(Message.SucceededConfigureDomChannel())
        })
      )

      expect(first.opened.map(({ parameters }) => parameters['symbol'])).toEqual(['AAPL'])
      expect(second.opened.map(({ parameters }) => parameters['symbol'])).toEqual(['MSFT'])
      expect(first.sent).toEqual([])
      expect(second.sent).toEqual([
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
