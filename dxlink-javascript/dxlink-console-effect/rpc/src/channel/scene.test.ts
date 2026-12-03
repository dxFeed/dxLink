import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { type Config, RpcConfigCodec } from '../request/model'
import { RpcChannelMessage, RpcChannelNoDeps, SendRequest, ValidateSendRequest } from './index'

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
  requestTemplate: '{"symbol":""}',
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

const UNARY_LIVE = 'live:"7"'
const BIDI_LIVE = 'live:"8"'

const at = (json: string) => ({ time: '10:00:00', json })

const opened = RpcChannelMessage.SucceededOpenCall({ submitted: at('{"symbol":"AAPL"}') })

const requests = HtmlLocator.role('group', { name: 'Requests' })
const received = HtmlLocator.role('group', { name: 'Received' })
const sendBox = HtmlLocator.label('Send another request')
const sendButton = HtmlLocator.role('button', { name: 'Send' })

/** An open unary call. */
const openUnaryScene = Effect.gen(function* () {
  const s = yield* HtmlScene.make(RpcChannelNoDeps, unaryProps)

  return s.subscription(UNARY_LIVE, opened)
})

/** A bidirectional call that is open and whose next request passed its check. */
const openBidiScene = Effect.gen(function* () {
  const s = yield* HtmlScene.make(RpcChannelNoDeps, bidiProps)

  return s.subscription(BIDI_LIVE, opened).resolve(
    ValidateSendRequest,
    RpcChannelMessage.SucceededValidateSendRequest({
      json: bidiConfig.requestTemplate,
      maybeError: Option.none(),
    })
  )
})

describe('a unary call', () => {
  it.effect('shows what it calls and waits while it opens', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcChannelNoDeps, unaryProps)
      s.expect(Locator.text('RPC #7'))
        .toExist()
        .expect(Locator.text('demo.v1.OrderService · Issue'))
        .toExist()
        .expect(Locator.text('waiting'))
        .toExist()
        .expect(Locator.text('REQUEST_RESPONSE'))
        .toExist()
        .expect(Locator.text('in: demo.v1.Order'))
        .toExist()
        .expect(Locator.text('out: demo.v1.Ack'))
        .toExist()
        .expect(Locator.inside(requests, Locator.text('0')))
        .toExist()
        .expect(Locator.text('No request yet.'))
        .toExist()
        .expect(Locator.inside(received, Locator.text('0')))
        .toExist()
        .expect(Locator.text('Waiting for the first response…'))
        .toExist()
    })
  )

  it.effect('counts the request it sent and the response it received', () =>
    Effect.gen(function* () {
      const s = yield* openUnaryScene
      s.expect(Locator.inside(requests, Locator.text('1')))
        .toExist()
        .expect(Locator.inside(requests, Locator.text('{"symbol":"AAPL"}')))
        .toExist()
        .expect(Locator.inside(received, Locator.text('0')))
        .toExist()
        .subscription(
          UNARY_LIVE,
          RpcChannelMessage.ReceivedResponses({ responses: [at('{"id":"42"}')] })
        )
        .subscription(UNARY_LIVE, RpcChannelMessage.EndedCall())
        .expect(Locator.inside(requests, Locator.text('1')))
        .toExist()
        .expect(Locator.inside(received, Locator.text('1')))
        .toExist()
        .expect(Locator.inside(received, Locator.text('{"id":"42"}')))
        .toExist()
        .expect(Locator.text('Waiting for the first response…'))
        .toBeAbsent()
        .expect(Locator.text('completed'))
        .toExist()
    })
  )

  it.effect('a call the server ends without a response says so', () =>
    Effect.gen(function* () {
      const s = yield* openUnaryScene
      s.subscription(UNARY_LIVE, RpcChannelMessage.EndedCall())
        .expect(Locator.text('The server closed the channel without a response.'))
        .toExist()
    })
  )

  it.effect('a failed call stops waiting for a response', () =>
    Effect.gen(function* () {
      const s = yield* openUnaryScene
      s.subscription(
        UNARY_LIVE,
        RpcChannelMessage.FailedCall({
          error: { type: 'TIMEOUT', message: 'late', time: '10:01:00' },
        })
      )
        .expect(Locator.text('The call failed without a response.'))
        .toExist()
        .expect(Locator.text('Waiting for the first response…'))
        .toBeAbsent()
        .expect(Locator.inside(requests, Locator.text('1')))
        .toExist()
        .expect(Locator.text('failed'))
        .toExist()
    })
  )

  it.effect('has no way to send another request', () =>
    Effect.gen(function* () {
      const s = yield* openUnaryScene
      s.expect(sendBox).toBeAbsent().expect(sendButton).toBeAbsent()
    })
  )
})

describe('a bidirectional call', () => {
  it.effect('offers to send another request once its draft passed the check', () =>
    Effect.gen(function* () {
      const s = yield* openBidiScene
      s.expect(sendBox)
        .toHaveValue('{"symbol":""}')
        .expect(sendBox)
        .toBeDisabled(false)
        .click(sendButton)
        .expectExact(SendRequest.make({ json: '{"symbol":""}' }))
        .resolve(
          SendRequest,
          RpcChannelMessage.SucceededSendRequest({
            submitted: at('{"symbol":""}'),
            seq: 2,
            isOnWire: true,
          })
        )
        .expect(Locator.inside(requests, Locator.text('2')))
        .toExist()
    })
  )

  it.effect('a draft that fails its check is shown with its error and cannot be sent', () =>
    Effect.gen(function* () {
      const s = yield* openBidiScene
      s.type(sendBox, '{"smybol":""}')
        .expectExact(ValidateSendRequest.make({ json: '{"smybol":""}' }))
        .expect(sendButton)
        .toBeDisabled()
        .resolve(
          ValidateSendRequest,
          RpcChannelMessage.SucceededValidateSendRequest({
            json: '{"smybol":""}',
            maybeError: Option.some('key "smybol" is unknown'),
          })
        )
        .expect(HtmlLocator.role('alert'))
        .toHaveText('key "smybol" is unknown')
        .expect(sendButton)
        .toBeDisabled()
    })
  )

  it.effect('a draft can be written while the call opens but not sent', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RpcChannelNoDeps, bidiProps)
      s.type(sendBox, '{"symbol":"MSFT"}')
        .expectNone()
        .expect(sendBox)
        .toHaveValue('{"symbol":"MSFT"}')
        .expect(sendButton)
        .toBeDisabled()
    })
  )

  it.effect('sending is disabled once the call completed', () =>
    Effect.gen(function* () {
      const s = yield* openBidiScene
      s.expect(sendButton)
        .toBeDisabled(false)
        .subscription(BIDI_LIVE, RpcChannelMessage.EndedCall())
        .expect(sendBox)
        .toBeDisabled()
        .expect(sendButton)
        .toBeDisabled()
    })
  )

  it.effect('sending is disabled once the call failed', () =>
    Effect.gen(function* () {
      const s = yield* openBidiScene
      s.subscription(
        BIDI_LIVE,
        RpcChannelMessage.FailedCall({
          error: { type: 'BAD_ACTION', message: 'no', time: '10:02:00' },
        })
      )
        .expect(sendBox)
        .toBeDisabled()
        .expect(sendButton)
        .toBeDisabled()
    })
  )
})

describe('a closed channel', () => {
  it.effect('stays as a closed record with nothing to send', () =>
    Effect.gen(function* () {
      const s = yield* openBidiScene
      s.subscription(
        BIDI_LIVE,
        RpcChannelMessage.ReceivedResponses({ responses: [at('{"id":"1"}')] })
      )
        .click(HtmlLocator.role('button', { name: 'Close channel' }))
        .expect(Locator.text('RPC #8'))
        .toExist()
        .expect(Locator.text('closed'))
        .toExist()
        .expect(Locator.text('call cancelled'))
        .toExist()
        .expect(Locator.inside(received, Locator.text('{"id":"1"}')))
        .toExist()
        .expect(sendBox)
        .toBeAbsent()
        .expect(sendButton)
        .toBeAbsent()
        .expect(HtmlLocator.role('button', { name: 'Close channel' }))
        .toBeAbsent()
    })
  )

  it.effect('a card can be collapsed and expanded again', () =>
    Effect.gen(function* () {
      const s = yield* openUnaryScene
      s.click(HtmlLocator.role('button', { name: 'Collapse' }))
        .expect(HtmlLocator.role('button', { name: 'Expand' }))
        .toExist()
        .click(HtmlLocator.role('button', { name: 'Expand' }))
        .expect(Locator.text('No request yet.'))
        .toBeAbsent()
        .expect(Locator.inside(requests, Locator.text('1')))
        .toExist()
    })
  )
})

describe('a request that has not gone out on the wire', () => {
  const queuedNote = Locator.text('10:00:00 · queued until the channel opens')

  it.effect('is shown as queued until the channel opens, then as plainly sent', () =>
    Effect.gen(function* () {
      const s = yield* openBidiScene
      s.expect(Locator.inside(requests, queuedNote))
        .toExist()
        .subscription(BIDI_LIVE, RpcChannelMessage.SentRequests({ throughSeq: 1 }))
        .expect(queuedNote)
        .toBeAbsent()
        .expect(Locator.inside(requests, Locator.text('10:00:00')))
        .toExist()
    })
  )

  it.effect('is shown as never sent when the call ends before its channel opened', () =>
    Effect.gen(function* () {
      const s = yield* openBidiScene
      s.subscription(BIDI_LIVE, RpcChannelMessage.EndedCall())
        .expect(
          Locator.inside(requests, Locator.text('10:00:00 · never sent: the channel did not open'))
        )
        .toExist()
    })
  )

  it.effect('a unary request is unconfirmed until a response arrives', () =>
    Effect.gen(function* () {
      const s = yield* openUnaryScene
      s.expect(Locator.text('10:00:00 · submitted, not yet confirmed sent'))
        .toExist()
        .subscription(
          UNARY_LIVE,
          RpcChannelMessage.ReceivedResponses({ responses: [at('{"id":"42"}')] })
        )
        .expect(Locator.text('10:00:00 · submitted, not yet confirmed sent'))
        .toBeAbsent()
    })
  )
})

describe('a closed card as a record', () => {
  it.effect('a completed call keeps its messages and its outcome, with nothing to send', () =>
    Effect.gen(function* () {
      const s = yield* openBidiScene
      s.subscription(BIDI_LIVE, RpcChannelMessage.SentRequests({ throughSeq: 1 }))
        .subscription(
          BIDI_LIVE,
          RpcChannelMessage.ReceivedResponses({ responses: [at('{"id":"1"}')] })
        )
        .subscription(BIDI_LIVE, RpcChannelMessage.EndedCall())
        .click(HtmlLocator.role('button', { name: 'Close channel' }))
        .expect(Locator.text('closed'))
        .toExist()
        .expect(Locator.text('call completed'))
        .toExist()
        .expect(Locator.inside(requests, Locator.text('{"symbol":"AAPL"}')))
        .toExist()
        .expect(Locator.inside(received, Locator.text('{"id":"1"}')))
        .toExist()
        .expect(sendBox)
        .toBeAbsent()
        .expect(sendButton)
        .toBeAbsent()
        .click(HtmlLocator.role('button', { name: 'Collapse' }))
        .click(HtmlLocator.role('button', { name: 'Expand' }))
        .expect(Locator.inside(received, Locator.text('{"id":"1"}')))
        .toExist()
    })
  )

  it.effect('a failed call keeps its failure and its error list', () =>
    Effect.gen(function* () {
      const s = yield* openUnaryScene
      s.subscription(
        UNARY_LIVE,
        RpcChannelMessage.FailedCall({
          error: { type: 'BAD_ACTION', message: 'rejected', time: '10:01:00' },
        })
      )
        .click(HtmlLocator.role('button', { name: 'Close channel' }))
        .expect(Locator.text('call failed'))
        .toExist()
        .expect(Locator.text('The call failed without a response.'))
        .toExist()
        .expect(Locator.inside(requests, Locator.text('{"symbol":"AAPL"}')))
        .toExist()
    })
  )
})
