import { assert, describe, it } from '@effect/vitest'
import { Option } from 'effect'

import { MAX_KEEPALIVE_SECONDS, keepaliveError, toClientParams } from './connectionForm'

const form = {
  url: ' wss://example.test ',
  keepaliveInterval: '30',
  keepaliveTimeout: '60',
  acceptKeepalive: '60',
}

describe('connection form', () => {
  it('takes a whole number of seconds from 1 up to what a timer can wait', () => {
    assert.isTrue(Option.isNone(keepaliveError('1')))
    assert.isTrue(Option.isNone(keepaliveError(String(MAX_KEEPALIVE_SECONDS))))
    assert.isTrue(Option.isSome(keepaliveError('')))
    assert.isTrue(Option.isSome(keepaliveError('0')))
    assert.isTrue(Option.isSome(keepaliveError(String(MAX_KEEPALIVE_SECONDS + 1))))
  })

  it('makes client parameters only when every keepalive is usable', () => {
    assert.deepStrictEqual(
      toClientParams(form),
      Option.some({
        url: 'wss://example.test',
        keepaliveInterval: 30,
        keepaliveTimeout: 60,
        acceptKeepaliveTimeout: 60,
      })
    )
    assert.isTrue(Option.isNone(toClientParams({ ...form, keepaliveInterval: '' })))
    assert.isTrue(Option.isNone(toClientParams({ ...form, keepaliveTimeout: '0' })))
    assert.isTrue(Option.isNone(toClientParams({ ...form, acceptKeepalive: '0' })))
  })
})
