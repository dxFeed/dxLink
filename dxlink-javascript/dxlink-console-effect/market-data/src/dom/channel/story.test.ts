import { Story } from 'effect/ui/testing'
import { assert, describe, expect, it } from '@effect/vitest'
import { Effect, Option, Schema } from 'effect'

import { DXLinkChannelState } from '@dxfeed/dxlink-api'
import { ChannelCard } from '@dxfeed/dxlink-console-effect-core'

import { ConfigureDomChannel } from './command'
import { DomChannelNoDeps } from './component'
import {
  applied,
  failure,
  openedModel,
  openingModel,
  props,
  succeededOpen,
} from './channel.fixture'
import { DomChannelMessage } from './message'
import { Lifecycle } from './model'
import { summarize } from './summary'
import { closeLifecycle, initDomChannel } from './update'

const opened = Lifecycle.Opened({
  protocolChannelId: 3,
  parameters: { symbol: 'AAPL', sources: 'ntv, glbx' },
  channelState: DXLinkChannelState.OPENED,
  applied,
  maybeSnapshot: Option.none(),
  acceptForm: { aggregationPeriod: '', depthLimit: '', orderFields: 'price, size' },
  isConfigurationOpen: false,
})

const snapshot = { time: 2, bids: [], asks: [{ price: 2, maybeSize: Option.some(2) }] }

const closedRecord = (maybeProtocolChannelId: Option.Option<number>) =>
  Lifecycle.Closed({ maybeSnapshot: Option.none(), maybeProtocolChannelId })

describe('channel', () => {
  it.effect('a new channel is opening, runs its live side and starts no Command', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)

      assert.deepStrictEqual(s.model.lifecycle, Lifecycle.Opening())
      assert.deepStrictEqual(s.model.maybeConfig, Option.some(props.config))
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.pending, [])
      assert.deepStrictEqual(s.subscriptions, ['live:"7"'])
    })
  )

  it('a config that cannot be read is held as None, for the live side to report', () => {
    assert.deepStrictEqual(
      initDomChannel({ channelId: '7', config: { symbol: 1 } }).maybeConfig,
      Option.none()
    )
  })

  it('an opening channel reports that it is opening', () => {
    expect(summarize(openingModel)).toEqual({
      subtitle: 'DOM · AAPL',
      maybeStatus: Option.some({ label: 'opening', tone: 'Warning' }),
      maybeChannelId: Option.none(),
      parameters: {},
      errors: [],
    })
  })

  it.effect('a channel that opened holds what the server answered and a fresh form', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.send(succeededOpen)

      assert.deepStrictEqual(s.model.lifecycle, opened)
      assert.deepStrictEqual(s.subscriptions, ['live:"7"'])
    })
  )

  it('an opened channel reports its protocol id, parameters and status', () => {
    expect(summarize(openedModel)).toEqual({
      subtitle: 'DOM · AAPL',
      maybeStatus: Option.some({ label: 'streaming', tone: 'Success' }),
      maybeChannelId: Option.some(3),
      parameters: { symbol: 'AAPL', sources: 'ntv, glbx' },
      errors: [],
    })
  })

  it.effect(
    'a protocol closure preserves the channel id, stops the live side and refuses configuration',
    () =>
      Effect.gen(function* () {
        const s = yield* Story.make(DomChannelNoDeps, props)
        s.given(openedModel).send(
          DomChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.CLOSED })
        )

        assert.deepStrictEqual(s.model.lifecycle, closedRecord(Option.some(3)))
        assert.deepStrictEqual(s.subscriptions, [])
        s.send(DomChannelMessage.ClickedApplyConfiguration()).expectNone()
      })
  )

  it.effect('a channel that failed to open says so and says why', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.send(
        DomChannelMessage.FailedOpenDomChannel({
          error: { type: 'UNKNOWN', message: 'no connection', time: '10:00' },
        })
      )

      assert.deepStrictEqual(s.model.lifecycle, Lifecycle.FailedToOpen())
      assert.deepStrictEqual(s.model.errorLog.errors, [
        { id: 1, type: 'UNKNOWN', message: 'no connection', time: '10:00' },
      ])
      assert.deepStrictEqual(
        summarize(s.model).maybeStatus,
        Option.some({ label: 'failed', tone: 'Danger' })
      )
      assert.deepStrictEqual(summarize(s.model).maybeChannelId, Option.none())
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )

  it.effect('a channel that failed to open takes no configuration and no events', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.send(DomChannelMessage.FailedOpenDomChannel({ error: failure }))
        .send(DomChannelMessage.UpdatedAcceptDepthLimit({ value: '5' }))
        .send(DomChannelMessage.ReceivedSnapshot({ snapshot }))
        .send(DomChannelMessage.ClickedApplyConfiguration())
        .expectNone()

      assert.deepStrictEqual(s.model.lifecycle, Lifecycle.FailedToOpen())
    })
  )

  it.effect('a snapshot replaces the book', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel)
        .send(
          DomChannelMessage.ReceivedSnapshot({
            snapshot: { time: 1, bids: [{ price: 1, maybeSize: Option.some(1) }], asks: [] },
          })
        )
        .send(DomChannelMessage.ReceivedSnapshot({ snapshot }))

      assert.deepStrictEqual(s.model.lifecycle, {
        ...opened,
        maybeSnapshot: Option.some(snapshot),
      })
    })
  )

  it.effect('the protocol state of an opened channel follows the client', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel).send(
        DomChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.REQUESTED })
      )

      assert.deepStrictEqual(s.model.lifecycle, {
        ...opened,
        channelState: DXLinkChannelState.REQUESTED,
      })
      assert.deepStrictEqual(
        summarize(s.model).maybeStatus,
        Option.some({ label: 'opening', tone: 'Warning' })
      )
    })
  )

  it('a number that is not finite is not a message', () => {
    assert.isFalse(
      Schema.is(DomChannelMessage)({
        _tag: 'ReceivedSnapshot',
        snapshot: { time: Number.NaN, bids: [], asks: [] },
      })
    )
  })

  it.effect('errors are logged newest first and can be cleared', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel)
        .send(
          DomChannelMessage.ReportedChannelError({
            error: { type: 'BAD_ACTION', message: 'first', time: '10:00' },
          })
        )
        .send(
          DomChannelMessage.ReportedChannelError({
            error: { type: 'TIMEOUT', message: 'second', time: '10:01' },
          })
        )

      assert.deepStrictEqual(
        s.model.errorLog.errors.map((error) => error.message),
        ['second', 'first']
      )
      s.send(DomChannelMessage.RequestedOpenCardErrors()).send(
        DomChannelMessage.ClickedClearCardErrors()
      )
      assert.deepStrictEqual(s.model.errorLog.errors, [])
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })
      )
    })
  )

  it.effect('applying sends what was typed; blanks ask for the server default', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel)
        .send(DomChannelMessage.UpdatedAcceptAggregationPeriod({ value: '0' }))
        .send(DomChannelMessage.UpdatedAcceptOrderFields({ value: 'price size, time' }))
        .send(DomChannelMessage.ClickedApplyConfiguration())
        .expectExact(
          ConfigureDomChannel.make({
            maybeAggregationPeriod: Option.some(0),
            maybeDepthLimit: Option.none(),
            maybeOrderFields: Option.some(['price', 'size', 'time']),
          })
        )
        .resolve(ConfigureDomChannel, DomChannelMessage.SucceededConfigureDomChannel())

      assert.deepStrictEqual(s.model.errorLog.errors, [])
    })
  )

  it.effect('blank order fields are left to the server', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel)
        .send(DomChannelMessage.UpdatedAcceptOrderFields({ value: '  ' }))
        .send(DomChannelMessage.ClickedApplyConfiguration())
        .expectExact(
          ConfigureDomChannel.make({
            maybeAggregationPeriod: Option.none(),
            maybeDepthLimit: Option.none(),
            maybeOrderFields: Option.none(),
          })
        )
        .resolve(ConfigureDomChannel, DomChannelMessage.SucceededConfigureDomChannel())
    })
  )

  it.effect('a configuration that could not be sent is logged and leaves the channel opened', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel)
        .send(DomChannelMessage.ClickedApplyConfiguration())
        .resolve(
          ConfigureDomChannel,
          DomChannelMessage.FailedConfigureDomChannel({ error: failure })
        )

      assert.deepStrictEqual(s.model.lifecycle, opened)
      assert.deepStrictEqual(s.model.errorLog.errors, [{ id: 1, ...failure }])
    })
  )

  it.effect('the server answer replaces the applied configuration', () =>
    Effect.gen(function* () {
      const answered = { ...applied, maybeDepthLimit: Option.some(5) }
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel).send(DomChannelMessage.ChangedAppliedConfig({ applied: answered }))

      assert.deepStrictEqual(s.model.lifecycle, { ...opened, applied: answered })
    })
  )

  it.effect('closing the card leaves a closed record and stops the live side', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel).send(DomChannelMessage.ClickedCloseCard())

      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.model.lifecycle, closedRecord(Option.some(3)))
      assert.deepStrictEqual(s.subscriptions, [])
      expect(summarize(s.model)).toEqual({
        subtitle: 'DOM · AAPL',
        maybeStatus: Option.some({ label: 'closed', tone: 'Neutral' }),
        maybeChannelId: Option.some(3),
        parameters: {},
        errors: [],
      })
    })
  )

  it.effect('closing the card keeps the last book, and expanding it again stays offline', () =>
    Effect.gen(function* () {
      const snapshot = { time: 5, bids: [{ price: 99, maybeSize: Option.some(1) }], asks: [] }
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel)
        .send(DomChannelMessage.ReceivedSnapshot({ snapshot }))
        .send(DomChannelMessage.ClickedCloseCard())

      assert.deepStrictEqual(
        s.model.lifecycle,
        Lifecycle.Closed({
          maybeProtocolChannelId: Option.some(3),
          maybeSnapshot: Option.some(snapshot),
        })
      )
      s.send(DomChannelMessage.ClickedToggleCard()).send(DomChannelMessage.ClickedToggleCard())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.subscriptions, [])
      s.expectNone()
    })
  )

  it.effect('a channel closed before it opened has no protocol id', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.send(DomChannelMessage.ClickedCloseCard())

      assert.deepStrictEqual(s.model.lifecycle, closedRecord(Option.none()))
    })
  )

  it('closing a closed channel keeps its record', () => {
    const closed = closeLifecycle(openedModel.lifecycle)

    assert.deepStrictEqual(closeLifecycle(closed), closed)
  })

  it.effect('collapsing the card keeps its live side running', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel).send(DomChannelMessage.ClickedToggleCard())

      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: false, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.subscriptions, ['live:"7"'])
    })
  )

  it.effect('a defect of the live side closes the card and is logged', () =>
    Effect.gen(function* () {
      const error = { type: 'CHANNEL_FAILED', message: 'Channel 7: boom', time: '10:00' }
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel).send(DomChannelMessage.FailedConnector({ error }))

      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.model.lifecycle, closedRecord(Option.some(3)))
      assert.deepStrictEqual(s.model.errorLog.errors, [{ id: 1, ...error }])
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )

  it.effect('the Configuration section opens and collapses, keeping the form', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel)
        .send(DomChannelMessage.UpdatedAcceptDepthLimit({ value: '5' }))
        .send(DomChannelMessage.ToggledConfiguration({ open: true }))

      assert.deepStrictEqual(s.model.lifecycle, {
        ...opened,
        acceptForm: { ...opened.acceptForm, depthLimit: '5' },
        isConfigurationOpen: true,
      })

      s.send(DomChannelMessage.ToggledConfiguration({ open: false }))
      assert.deepStrictEqual(s.model.lifecycle, {
        ...opened,
        acceptForm: { ...opened.acceptForm, depthLimit: '5' },
      })
    })
  )

  it.effect('a late event does not move a closed channel back to opened', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.given(openedModel).send(DomChannelMessage.ClickedCloseCard())
      const closed = s.model

      s.send(DomChannelMessage.ChangedChannelState({ channelState: DXLinkChannelState.OPENED }))
        .send(DomChannelMessage.ReceivedSnapshot({ snapshot }))
        .send(DomChannelMessage.ChangedAppliedConfig({ applied }))
        .send(DomChannelMessage.ToggledConfiguration({ open: true }))
        .send(DomChannelMessage.UpdatedAcceptDepthLimit({ value: '5' }))
        .send(DomChannelMessage.ClickedApplyConfiguration())
        .expectNone()

      assert.deepStrictEqual(s.model, closed)
    })
  )

  it.effect('an open result that arrives after the card was closed leaves the record closed', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.send(DomChannelMessage.ClickedCloseCard()).send(succeededOpen).expectNone()

      assert.deepStrictEqual(s.model.lifecycle, closedRecord(Option.none()))
    })
  )

  it.effect('an open that fails after the card was closed is logged and stays closed', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DomChannelNoDeps, props)
      s.send(DomChannelMessage.ClickedCloseCard()).send(
        DomChannelMessage.FailedOpenDomChannel({ error: failure })
      )

      assert.deepStrictEqual(s.model.lifecycle, closedRecord(Option.none()))
      assert.deepStrictEqual(s.model.errorLog.errors, [{ id: 1, ...failure }])
    })
  )
})
