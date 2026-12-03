import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator, Story } from 'effect/ui/testing'
import { Popover, PopoverEvents } from 'effect/ui/kit'
import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'

import type { ErrorLog } from '../domain/error'
import { EchoChannel, EchoChannelMessage, type EchoChannelModel } from '../echoPlugin.fixture'
import { ChannelCard } from './card'

const props = { channelId: '1', config: { text: 'hello there' } }

const twoErrors: ErrorLog = {
  errors: [
    { id: 2, type: 'BAD_ACTION', message: 'second failure', time: '10:00:02' },
    { id: 1, type: 'TIMEOUT', message: 'first failure', time: '10:00:01' },
  ],
  nextId: 3,
}

describe('channel card state', () => {
  it.effect('a new card is open, decoded from its config, and runs its live work', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(EchoChannel, props)
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })
      )
      assert.strictEqual(s.model.text, 'hello there')
      assert.deepStrictEqual(s.subscriptions, ['live:"1"'])
    })
  )

  it.effect('a closed card stops its live work, and expanding it never starts it again', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(EchoChannel, props)
      s.send(EchoChannelMessage.ClickedToggleCard())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: false, isErrorListOpen: false })
      )
      s.send(EchoChannelMessage.ClickedCloseCard())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: false, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.subscriptions, [])
      s.send(EchoChannelMessage.ClickedToggleCard())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.subscriptions, [])
      s.send(EchoChannelMessage.ClickedToggleCard())
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )

  it.effect("a closed card's error list still opens and clears", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(EchoChannel, props)
      s.given((model: EchoChannelModel) => ({ ...model, errorLog: twoErrors }))
        .send(EchoChannelMessage.ClickedCloseCard())
        .send(EchoChannelMessage.RequestedOpenCardErrors())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: true })
      )
      s.send(EchoChannelMessage.ClickedClearCardErrors())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.model.errorLog.errors, [])
    })
  )

  it.effect('a connector defect closes the card and records the reason in its own log', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(EchoChannel, props)
      const error = { type: 'CHANNEL_FAILED', message: 'Channel 1: failed', time: '12:00:00' }
      s.send(EchoChannelMessage.FailedConnector({ error }))
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.model.errorLog.errors[0], { id: 1, ...error })
    })
  )

  it.effect('each card owns its error list, and clearing the errors closes it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(EchoChannel, props)
      s.given((model: EchoChannelModel) => ({ ...model, errorLog: twoErrors })).send(
        EchoChannelMessage.RequestedOpenCardErrors()
      )
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: true })
      )
      s.send(EchoChannelMessage.ClickedClearCardErrors())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.model.errorLog, { errors: [], nextId: 3 })
    })
  )
})

describe('Kit.ChannelCard', () => {
  it.effect('closing a channel keeps its card as a read-only record', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EchoChannel, props)
      s.expect(HtmlLocator.role('heading', { name: 'Echo #1' }))
        .toExist()
        .expect(Locator.text('echo: hello there'))
        .toExist()
        .expect(HtmlLocator.role('button', { name: 'Shout' }))
        .toExist()
        .click(HtmlLocator.role('button', { name: 'Close channel' }))
        .expect(Locator.text('closed'))
        .toExist()
        .expect(HtmlLocator.role('button', { name: 'Close channel' }))
        .toBeAbsent()
        .expect(HtmlLocator.role('heading', { name: 'Echo #1' }))
        .toExist()
        .expect(Locator.text('text: hello there'))
        .toExist()
        .expect(Locator.text('echo: hello there'))
        .toExist()
        .expect(HtmlLocator.role('button', { name: 'Shout' }))
        .toBeAbsent()
        .click(HtmlLocator.role('button', { name: 'Collapse' }))
        .expect(HtmlLocator.role('button', { name: 'Expand' }))
        .toExist()
    })
  )

  it.effect("a closed card's errors can be read and cleared", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EchoChannel, props)
      s.given((model: EchoChannelModel) => ({
        ...model,
        card: ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false }),
        errorLog: twoErrors,
      }))
        .childEmit(
          Popover,
          PopoverEvents.RequestedOpen({ triggerId: null, reason: 'trigger-press' })
        )
        .expect(Locator.text('first failure'))
        .toExist()
        .click(HtmlLocator.role('button', { name: 'Clear' }))
        .expect(HtmlLocator.role('button', { name: '2 errors' }))
        .toBeAbsent()
        .expect(Locator.text('closed'))
        .toExist()
    })
  )

  it.effect('collapsing keeps the body in the page, hidden', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EchoChannel, props)
      s.click(HtmlLocator.role('button', { name: 'Collapse' }))
        .expect(HtmlLocator.role('button', { name: 'Expand' }))
        .toExist()
        .expect(Locator.text('echo: hello there'))
        .toExist()
    })
  )

  it.effect("a card's errors open in a list of its own and are cleared from there", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EchoChannel, props)
      s.given((model: EchoChannelModel) => ({ ...model, errorLog: twoErrors }))
        .expect(HtmlLocator.role('button', { name: '2 errors' }))
        .toExist()
        .childEmit(
          Popover,
          PopoverEvents.RequestedOpen({ triggerId: null, reason: 'trigger-press' })
        )
        .expect(Locator.text('Channel errors'))
        .toExist()
        .expect(Locator.text('BAD_ACTION'))
        .toExist()
        .expect(Locator.text('second failure'))
        .toExist()
        .click(HtmlLocator.role('button', { name: 'Clear' }))
        .expect(Locator.text('Channel errors'))
        .toBeAbsent()
        .expect(HtmlLocator.role('button', { name: '2 errors' }))
        .toBeAbsent()
        .expect(HtmlLocator.role('heading', { name: 'Echo #1' }))
        .toExist()
    })
  )

  it.effect('a card without errors has no error button', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EchoChannel, props)
      s.expect(HtmlLocator.role('button', { name: /error/ })).toBeAbsent()
    })
  )
})
