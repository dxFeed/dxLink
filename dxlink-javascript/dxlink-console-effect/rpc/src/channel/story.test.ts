import { Story } from 'effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { ChannelCard } from '@dxfeed/dxlink-console-effect-core'

import { type Config, RpcConfigCodec, Validation } from '../request/model'
import { REGISTRY_NOT_RETAINED } from '../service'
import {
  MAX_MESSAGES,
  MAX_PENDING_REQUESTS,
  RpcChannelMessage,
  RpcChannelNoDeps,
  SendRequest,
  UNREADABLE_CONFIG,
  ValidateSendRequest,
  canSend,
  pendingRequestCount,
  summarize,
} from './index'

const unaryConfig: Config = {
  registryId: 1,
  serviceName: 'demo.v1.OrderService',
  methodLocalName: 'issue',
  methodName: 'Issue',
  modelLabel: 'REQUEST_RESPONSE',
  isBidirectional: false,
  inputTypeName: 'demo.v1.Order',
  outputTypeName: 'demo.v1.Ack',
  requestJson: '{"symbol":"AAPL"}',
  requestTemplate: '{\n  "symbol": ""\n}',
}

const bidiConfig: Config = {
  ...unaryConfig,
  methodLocalName: 'trade',
  methodName: 'Trade',
  modelLabel: 'STREAM_STREAM',
  isBidirectional: true,
}

const unaryProps = { channelId: '7', config: RpcConfigCodec.encode(unaryConfig) }
const bidiProps = { channelId: '8', config: RpcConfigCodec.encode(bidiConfig) }

const sent = (json: string) => ({ time: '10:00:00', json })

const opened = RpcChannelMessage.SucceededOpenCall({ submitted: sent('{"symbol":"AAPL"}') })

/** A bidirectional call that is open and whose next request passed its check. */
const openBidiStory = Effect.gen(function* () {
  const s = yield* Story.make(RpcChannelNoDeps, bidiProps)
  s.send(opened).resolve(
    ValidateSendRequest,
    RpcChannelMessage.SucceededValidateSendRequest({
      json: bidiConfig.requestTemplate,
      maybeError: Option.none(),
    })
  )

  return s
})

describe('opening a call', () => {
  it.effect('a channel starts out opening, with no Command of its own, and runs its call', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcChannelNoDeps, unaryProps)
      s.expectNone()
      assert.strictEqual(s.model.callState, 'Opening')
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.subscriptions, ['live:"7"'])
      assert.deepInclude(summarize(s.model), {
        subtitle: 'demo.v1.OrderService · Issue',
        maybeChannelId: Option.none(),
        parameters: { service: 'demo.v1.OrderService', methodName: 'Issue' },
      })
      assert.deepStrictEqual(
        summarize(s.model).maybeStatus,
        Option.some({ label: 'waiting', tone: 'Warning' })
      )
    })
  )

  it.effect(
    'a config the channel cannot read fails on its own card once its live side says so',
    () =>
      Effect.gen(function* () {
        const s = yield* Story.make(RpcChannelNoDeps, {
          channelId: '9',
          config: { method: 'Issue' },
        })
        s.expectNone()
        assert.deepStrictEqual(s.model.maybeConfig, Option.none())
        assert.strictEqual(s.model.callState, 'Opening')
        assert.deepStrictEqual(s.subscriptions, ['live:"9"'])
        assert.deepInclude(summarize(s.model), { subtitle: '—', parameters: {} })
        s.send(
          RpcChannelMessage.FailedOpenCall({
            error: { type: 'UNKNOWN', message: UNREADABLE_CONFIG, time: '10:00' },
          })
        )
        assert.strictEqual(s.model.callState, 'Failed')
        assert.deepStrictEqual(summarize(s.model).errors, [
          { id: 1, type: 'UNKNOWN', message: UNREADABLE_CONFIG, time: '10:00' },
        ])
        assert.deepStrictEqual(s.subscriptions, [])
      })
  )

  it.effect(
    'a unary call shows exactly one request sent, and stops its live side once it ends',
    () =>
      Effect.gen(function* () {
        const s = yield* Story.make(RpcChannelNoDeps, unaryProps)
        s.send(opened)
          .expectNone()
          .send(RpcChannelMessage.ReceivedResponses({ responses: [sent('{"id":"1"}')] }))
          .send(RpcChannelMessage.EndedCall())
        assert.deepStrictEqual(s.model.requests, [
          { id: 1, seq: 1, time: '10:00:00', json: '{"symbol":"AAPL"}' },
        ])
        assert.deepStrictEqual(s.model.responses, [{ id: 2, time: '10:00:00', json: '{"id":"1"}' }])
        // A response is the sign that the opening request went out.
        assert.strictEqual(s.model.wireSeq, 1)
        assert.strictEqual(s.model.callState, 'Completed')
        assert.deepStrictEqual(
          summarize(s.model).maybeStatus,
          Option.some({ label: 'completed', tone: 'Neutral' })
        )
        assert.deepStrictEqual(s.subscriptions, [])
      })
  )

  it.effect('a call that cannot be made fails on its own card', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcChannelNoDeps, unaryProps)
      s.send(
        RpcChannelMessage.FailedOpenCall({
          error: { type: 'UNKNOWN', message: 'no such method', time: '10:00' },
        })
      )
      assert.strictEqual(s.model.callState, 'Failed')
      assert.deepStrictEqual(summarize(s.model).errors, [
        { id: 1, type: 'UNKNOWN', message: 'no such method', time: '10:00' },
      ])
      assert.deepStrictEqual(s.subscriptions, [])
      s.send(RpcChannelMessage.ClickedClearCardErrors())
      assert.deepStrictEqual(s.model.errorLog.errors, [])
    })
  )
})

describe('responses', () => {
  it.effect('are kept newest first and counted as streaming', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcChannelNoDeps, unaryProps)
      s.send(
        RpcChannelMessage.ReceivedResponses({ responses: [sent('"first"'), sent('"second"')] })
      ).send(RpcChannelMessage.ReceivedResponses({ responses: [sent('"third"')] }))
      assert.deepStrictEqual(
        s.model.responses.map((entry) => [entry.id, entry.json]),
        [
          [3, '"third"'],
          [2, '"second"'],
          [1, '"first"'],
        ]
      )
      assert.deepStrictEqual(
        summarize(s.model).maybeStatus,
        Option.some({ label: 'streaming', tone: 'Success' })
      )
    })
  )

  it.effect('only the most recent are retained', () =>
    Effect.gen(function* () {
      const responses = Array.from({ length: MAX_MESSAGES + 5 }, (_, index) => sent(String(index)))
      const s = yield* Story.make(RpcChannelNoDeps, unaryProps)
      s.send(RpcChannelMessage.ReceivedResponses({ responses }))
      assert.strictEqual(s.model.responses.length, MAX_MESSAGES)
      assert.strictEqual(s.model.responses[0]?.json, String(MAX_MESSAGES + 4))
    })
  )

  it.effect('a failure after completion is still a failure, and completion does not hide one', () =>
    Effect.gen(function* () {
      const error = { type: 'BAD_ACTION', message: 'rejected', time: '10:01' }
      const s = yield* Story.make(RpcChannelNoDeps, unaryProps)
      s.send(RpcChannelMessage.FailedCall({ error })).send(RpcChannelMessage.EndedCall())
      assert.strictEqual(s.model.callState, 'Failed')
      assert.strictEqual(s.model.errorLog.errors.length, 1)
    })
  )
})

describe('a bidirectional call', () => {
  it.effect('checks its next request once the call is open', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcChannelNoDeps, bidiProps)
      s.send(opened).expectExact(ValidateSendRequest.make({ json: bidiConfig.requestTemplate }))
      assert.deepStrictEqual(s.model.sendValidation, Validation.Pending())
      s.resolve(
        ValidateSendRequest,
        RpcChannelMessage.SucceededValidateSendRequest({
          json: bidiConfig.requestTemplate,
          maybeError: Option.none(),
        })
      )
      assert.strictEqual(s.model.callState, 'Active')
      assert.deepStrictEqual(s.model.sendValidation, Validation.Valid())
      assert.deepStrictEqual(s.subscriptions, ['live:"8"'])
    })
  )

  it.effect('sends another request and counts it', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.ClickedSend())
        .expectExact(SendRequest.make({ json: bidiConfig.requestTemplate }))
        .resolve(
          SendRequest,
          RpcChannelMessage.SucceededSendRequest({
            submitted: sent('{"symbol":""}'),
            seq: 2,
            isOnWire: true,
          })
        )
      assert.deepStrictEqual(
        s.model.requests.map((entry) => entry.json),
        ['{"symbol":""}', '{"symbol":"AAPL"}']
      )
      assert.strictEqual(s.model.callState, 'Active')
    })
  )

  it.effect('does not send a request that failed its check', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.UpdatedSendJson({ value: '{"smybol":""}' }))
        .resolve(
          ValidateSendRequest,
          RpcChannelMessage.SucceededValidateSendRequest({
            json: '{"smybol":""}',
            maybeError: Option.some('unknown field'),
          })
        )
        .send(RpcChannelMessage.ClickedSend())
        .expectNone()
      assert.deepStrictEqual(s.model.sendValidation, Validation.Invalid({ error: 'unknown field' }))
    })
  )

  it.effect('a newer draft replaces the check of an older one', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.UpdatedSendJson({ value: '{"smybol":""}' }))
        .send(RpcChannelMessage.UpdatedSendJson({ value: '{"symbol":"MSFT"}' }))
        .expectExact(ValidateSendRequest.make({ json: '{"symbol":"MSFT"}' }))
      assert.deepStrictEqual(
        s.interrupted.map((command) => command.name),
        ['rpc/ValidateSendRequest']
      )
      assert.deepStrictEqual(s.model.sendValidation, Validation.Pending())
      s.resolve(
        ValidateSendRequest,
        RpcChannelMessage.SucceededValidateSendRequest({
          json: '{"symbol":"MSFT"}',
          maybeError: Option.none(),
        })
      )
      assert.deepStrictEqual(s.model.sendValidation, Validation.Valid())
    })
  )

  it.effect('a verdict on text that has since changed is ignored', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.UpdatedSendJson({ value: '{"symbol":"MSFT"}' })).send(
        RpcChannelMessage.SucceededValidateSendRequest({
          json: '{"smybol":""}',
          maybeError: Option.some('unknown field'),
        })
      )
      assert.deepStrictEqual(s.model.sendValidation, Validation.Pending())
      s.resolve(
        ValidateSendRequest,
        RpcChannelMessage.SucceededValidateSendRequest({
          json: '{"symbol":"MSFT"}',
          maybeError: Option.none(),
        })
      )
      assert.deepStrictEqual(s.model.sendValidation, Validation.Valid())
    })
  )

  it.effect('sends nothing once the call has completed', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.EndedCall()).send(RpcChannelMessage.ClickedSend()).expectNone()
    })
  )

  it.effect('sends nothing once the call has failed', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(
        RpcChannelMessage.FailedCall({ error: { type: 'TIMEOUT', message: 'late', time: '10:03' } })
      )
        .send(RpcChannelMessage.ClickedSend())
        .expectNone()
    })
  )

  it.effect('a rejected send is reported on the card and ends the call', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.ClickedSend()).resolve(
        SendRequest,
        RpcChannelMessage.FailedSendRequest({
          error: { type: 'UNKNOWN', message: 'closed', time: '10:04' },
        })
      )
      assert.strictEqual(s.model.callState, 'Failed')
      assert.strictEqual(s.model.errorLog.errors[0]?.message, 'closed')
    })
  )
})

describe('a bidirectional call that is not open', () => {
  it.effect('a request drafted while the call opens is checked once it is open', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcChannelNoDeps, bidiProps)
      s.send(RpcChannelMessage.UpdatedSendJson({ value: '{"symbol":"MSFT"}' })).expectNone()
      assert.strictEqual(s.model.callState, 'Opening')
      assert.deepStrictEqual(s.model.sendValidation, Validation.Pending())
      s.send(opened)
        .expectExact(ValidateSendRequest.make({ json: '{"symbol":"MSFT"}' }))
        .resolve(
          ValidateSendRequest,
          RpcChannelMessage.SucceededValidateSendRequest({
            json: '{"symbol":"MSFT"}',
            maybeError: Option.none(),
          })
        )
      assert.strictEqual(s.model.callState, 'Active')
      assert.deepStrictEqual(s.model.sendValidation, Validation.Valid())
    })
  )

  it.effect('a check that finds no live call reports it and ends the call', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.UpdatedSendJson({ value: '{}' })).resolve(
        ValidateSendRequest,
        RpcChannelMessage.FailedValidateSendRequest({
          json: '{}',
          error: { type: 'UNKNOWN', message: 'The call is no longer open.', time: '10:05' },
        })
      )
      assert.strictEqual(s.model.callState, 'Failed')
      assert.deepStrictEqual(summarize(s.model).errors, [
        { id: 1, type: 'UNKNOWN', message: 'The call is no longer open.', time: '10:05' },
      ])
      s.send(RpcChannelMessage.ClickedSend()).expectNone()
    })
  )

  it.effect('a call whose definitions are gone fails on its own card', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcChannelNoDeps, bidiProps)
      s.send(
        RpcChannelMessage.FailedOpenCall({
          error: { type: 'UNKNOWN', message: REGISTRY_NOT_RETAINED, time: '10:06' },
        })
      ).expectNone()
      assert.strictEqual(s.model.callState, 'Failed')
      assert.strictEqual(summarize(s.model).errors[0]?.message, REGISTRY_NOT_RETAINED)
      assert.deepStrictEqual(
        summarize(s.model).maybeStatus,
        Option.some({ label: 'failed', tone: 'Danger' })
      )
    })
  )
})

describe('closing', () => {
  it.effect('ends the call: the card closes and its live side stops', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      const before = s.model
      s.send(RpcChannelMessage.ClickedCloseCard())
      assert.deepStrictEqual(s.model, {
        ...before,
        callState: 'Closed',
        card: ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false }),
      })
      assert.deepStrictEqual(
        summarize(s.model).maybeStatus,
        Option.some({ label: 'closed', tone: 'Neutral' })
      )
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )

  it.effect('nothing the call reports afterwards revives it', () =>
    Effect.gen(function* () {
      const error = { type: 'TIMEOUT', message: 'late', time: '10:07' }
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.ClickedCloseCard())
      const closed = s.model
      s.send(RpcChannelMessage.ReceivedResponses({ responses: [sent('{"id":"9"}')] }))
        .send(RpcChannelMessage.EndedCall())
        .send(RpcChannelMessage.FailedCall({ error }))
        .send(RpcChannelMessage.FailedOpenCall({ error }))
        .send(RpcChannelMessage.FailedSendRequest({ error }))
        .send(
          RpcChannelMessage.SucceededSendRequest({ submitted: sent('{}'), seq: 2, isOnWire: true })
        )
        .send(RpcChannelMessage.SentRequests({ throughSeq: 1 }))
        .send(RpcChannelMessage.FailedValidateSendRequest({ json: closed.sendJson, error }))
        .send(
          RpcChannelMessage.SucceededValidateSendRequest({
            json: closed.sendJson,
            maybeError: Option.some('late verdict'),
          })
        )
        .expectNone()
      assert.deepStrictEqual(s.model, closed)
    })
  )

  it.effect('nothing can be drafted or sent on a closed channel', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.ClickedCloseCard())
      const closed = s.model
      s.send(RpcChannelMessage.UpdatedSendJson({ value: '{"symbol":"MSFT"}' }))
        .send(RpcChannelMessage.ClickedSend())
        .expectNone()
      assert.deepStrictEqual(s.model, closed)
    })
  )

  it.effect('a call that reports itself open after its card was closed changes nothing', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcChannelNoDeps, bidiProps)
      s.send(RpcChannelMessage.ClickedCloseCard())
      const closed = s.model
      s.send(opened).expectNone()
      assert.deepStrictEqual(s.model, closed)
    })
  )

  it.effect('a connector defect closes the card and records the reason in its own log', () =>
    Effect.gen(function* () {
      const error = { type: 'CHANNEL_FAILED', message: 'Channel 7: failed', time: '12:00:00' }
      const s = yield* Story.make(RpcChannelNoDeps, unaryProps)
      s.send(RpcChannelMessage.FailedChannelConnector({ error }))
      assert.strictEqual(s.model.callState, 'Closed')
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.model.errorLog.errors[0], { id: 1, ...error })
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )
})

describe('the card', () => {
  it.effect('collapses and expands, and keeps its live side while collapsed', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcChannelNoDeps, unaryProps)
      s.send(RpcChannelMessage.ClickedToggleCard())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: false, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.subscriptions, ['live:"7"'])
      s.send(RpcChannelMessage.ClickedToggleCard())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })
      )
    })
  )

  it.effect('opens its error list, and clearing the errors closes it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcChannelNoDeps, unaryProps)
      s.send(
        RpcChannelMessage.FailedCall({ error: { type: 'TIMEOUT', message: 'late', time: '10:08' } })
      ).send(RpcChannelMessage.RequestedOpenCardErrors())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: true })
      )
      s.send(RpcChannelMessage.ClickedClearCardErrors())
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.model.errorLog.errors, [])
    })
  )
})

describe('a request submitted locally and one sent on the wire', () => {
  it.effect('the opening request is submitted until the transport says it went out', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      assert.strictEqual(s.model.wireSeq, 0)
      assert.strictEqual(pendingRequestCount(s.model), 1)
      s.send(RpcChannelMessage.SentRequests({ throughSeq: 1 }))
      assert.strictEqual(s.model.wireSeq, 1)
      assert.strictEqual(pendingRequestCount(s.model), 0)
    })
  )

  it.effect('a request sent while the channel opens waits, and goes out with the drain', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.ClickedSend()).resolve(
        SendRequest,
        RpcChannelMessage.SucceededSendRequest({
          submitted: sent('{"symbol":""}'),
          seq: 2,
          isOnWire: false,
        })
      )
      assert.strictEqual(pendingRequestCount(s.model), 2)
      // A report that only the opening request went out leaves the later one waiting.
      s.send(RpcChannelMessage.SentRequests({ throughSeq: 1 }))
      assert.strictEqual(pendingRequestCount(s.model), 1)
      s.send(RpcChannelMessage.SentRequests({ throughSeq: 2 }))
      assert.strictEqual(pendingRequestCount(s.model), 0)
      // An older report, arriving late, does not undo a newer one.
      s.send(RpcChannelMessage.SentRequests({ throughSeq: 1 }))
      assert.strictEqual(s.model.wireSeq, 2)
    })
  )

  it.effect('a request that went straight out means every earlier one did too', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.ClickedSend()).resolve(
        SendRequest,
        RpcChannelMessage.SucceededSendRequest({
          submitted: sent('{"symbol":""}'),
          seq: 2,
          isOnWire: true,
        })
      )
      assert.strictEqual(s.model.wireSeq, 2)
      assert.strictEqual(pendingRequestCount(s.model), 0)
    })
  )

  it.effect('a call closed before its channel opened keeps its request as never sent', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.ClickedCloseCard())
      assert.strictEqual(s.model.callState, 'Closed')
      assert.strictEqual(s.model.requests.length, 1)
      assert.strictEqual(pendingRequestCount(s.model), 1)
    })
  )

  it.effect(`no more than ${MAX_PENDING_REQUESTS} requests are sent while the channel opens`, () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      // The opening request is waiting already.
      for (let seq = 2; seq <= MAX_PENDING_REQUESTS; seq++) {
        s.send(RpcChannelMessage.ClickedSend()).resolve(
          SendRequest,
          RpcChannelMessage.SucceededSendRequest({ submitted: sent('{}'), seq, isOnWire: false })
        )
      }
      assert.strictEqual(pendingRequestCount(s.model), MAX_PENDING_REQUESTS)
      assert.isFalse(canSend(s.model))
      s.send(RpcChannelMessage.ClickedSend()).expectNone()

      s.send(RpcChannelMessage.SentRequests({ throughSeq: MAX_PENDING_REQUESTS }))
      assert.isTrue(canSend(s.model))
      s.send(RpcChannelMessage.ClickedSend())
        .expectExact(SendRequest.make({ json: bidiConfig.requestTemplate }))
        .resolve(
          SendRequest,
          RpcChannelMessage.SucceededSendRequest({
            submitted: sent('{}'),
            seq: MAX_PENDING_REQUESTS + 1,
            isOnWire: true,
          })
        )
    })
  )
})

describe('a closed card keeps its record', () => {
  it.effect('closing a completed call keeps its outcome, its messages and its errors', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(RpcChannelNoDeps, unaryProps)
      s.send(opened)
        .send(RpcChannelMessage.ReceivedResponses({ responses: [sent('{"id":"1"}')] }))
        .send(RpcChannelMessage.EndedCall())
      const completed = s.model
      s.send(RpcChannelMessage.ClickedCloseCard())
      assert.deepStrictEqual(s.model, {
        ...completed,
        card: ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false }),
      })
      assert.deepStrictEqual(
        summarize(s.model).maybeStatus,
        Option.some({ label: 'completed', tone: 'Neutral' })
      )
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )

  it.effect('closing a failed call keeps it failed, with its error list usable', () =>
    Effect.gen(function* () {
      const error = { type: 'BAD_ACTION', message: 'rejected', time: '10:09' }
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.FailedCall({ error }))
        .send(RpcChannelMessage.ClickedCloseCard())
        .send(RpcChannelMessage.RequestedOpenCardErrors())
      assert.strictEqual(s.model.callState, 'Failed')
      assert.deepStrictEqual(
        summarize(s.model).maybeStatus,
        Option.some({ label: 'failed', tone: 'Danger' })
      )
      assert.deepStrictEqual(summarize(s.model).errors, [{ id: 1, ...error }])
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: true })
      )
      s.send(RpcChannelMessage.ClickedClearCardErrors())
      assert.deepStrictEqual(s.model.errorLog.errors, [])
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false })
      )
    })
  )

  it.effect('a closed card collapses and expands without running its call again', () =>
    Effect.gen(function* () {
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.ClickedCloseCard())
        .send(RpcChannelMessage.ClickedToggleCard())
        .send(RpcChannelMessage.ClickedToggleCard())
        .expectNone()
      assert.deepStrictEqual(
        s.model.card,
        ChannelCard.Closed({ isExpanded: true, isErrorListOpen: false })
      )
      assert.deepStrictEqual(s.subscriptions, [])
    })
  )

  it.effect('a completed call whose card is closed takes no late Command result', () =>
    Effect.gen(function* () {
      const error = { type: 'UNKNOWN', message: 'late', time: '10:10' }
      const s = yield* openBidiStory
      s.send(RpcChannelMessage.EndedCall()).send(RpcChannelMessage.ClickedCloseCard())
      const closed = s.model
      s.send(
        RpcChannelMessage.SucceededSendRequest({ submitted: sent('{}'), seq: 2, isOnWire: true })
      )
        .send(RpcChannelMessage.FailedSendRequest({ error }))
        .send(RpcChannelMessage.FailedCall({ error }))
        .send(RpcChannelMessage.SentRequests({ throughSeq: 1 }))
      assert.deepStrictEqual(s.model, closed)
      assert.strictEqual(s.model.callState, 'Completed')
    })
  )
})
