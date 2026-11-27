import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { makeChannelHandles } from './handles'

describe('makeChannelHandles', () => {
  it.effect('files a handle under its card until it is taken, once', () =>
    Effect.gen(function* () {
      const handles = yield* makeChannelHandles<string>()
      yield* handles.put('1', 'feed one')

      assert.deepStrictEqual(yield* handles.get('1'), Option.some('feed one'))
      assert.deepStrictEqual(yield* handles.get('2'), Option.none())
      assert.deepStrictEqual(yield* handles.take('1'), Option.some('feed one'))
      assert.deepStrictEqual(yield* handles.take('1'), Option.none())
      assert.deepStrictEqual(yield* handles.get('1'), Option.none())
    })
  )
})
