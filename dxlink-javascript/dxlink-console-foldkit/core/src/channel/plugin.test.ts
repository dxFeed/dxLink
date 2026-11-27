import { assert, describe, it } from '@effect/vitest'
import { Option, Schema } from 'effect'

import { makeChannelConfig } from './plugin'

const Config = Schema.Struct({
  symbol: Schema.String,
  maybeDepth: Schema.Option(Schema.Finite),
})

describe('makeChannelConfig', () => {
  const codec = makeChannelConfig(Config)

  it('carries a config from a Request to a Channel as JSON, Options included', () => {
    const config = { symbol: 'AAPL', maybeDepth: Option.some(10) }
    const json = codec.encode(config)

    assert.deepStrictEqual(JSON.parse(JSON.stringify(json)), json)
    assert.deepStrictEqual(codec.decode(json), Option.some(config))
    assert.deepStrictEqual(
      codec.decode(codec.encode({ symbol: 'IBM', maybeDepth: Option.none() })),
      Option.some({ symbol: 'IBM', maybeDepth: Option.none() })
    )
  })

  it('decodes anything else as None, so a Channel can show an error instead of crashing', () => {
    assert.deepStrictEqual(codec.decode({ symbol: 7 }), Option.none())
    assert.deepStrictEqual(codec.decode(null), Option.none())
  })
})
