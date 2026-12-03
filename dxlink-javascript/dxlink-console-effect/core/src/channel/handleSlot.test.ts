import { Command, Component, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { assert, describe, it } from '@effect/vitest'
import { Context, Effect, Layer, Option, Schema } from 'effect'

import { type ChannelHandleSlot, makeChannelHandleSlot } from './handleSlot'

class ProbeSlot extends Context.Service<ProbeSlot, ChannelHandleSlot<string>>()(
  '@dxfeed/dxlink-console-effect-core/test/ProbeSlot'
) {
  static readonly layer = Layer.effect(
    ProbeSlot,
    Effect.map(makeChannelHandleSlot<string>(), ProbeSlot.of)
  )
}

const ProbeMessage = UiSchema.TaggedEnum({
  ClickedFill: {},
  ClickedRead: {},
  CompletedReadSlot: { seen: Schema.String },
})

class FillSlot extends Command.Service<FillSlot>()('test/FillSlot', {
  args: { handle: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const slot = yield* ProbeSlot
      return ({ handle }) => slot.set(handle)
    })
  )
}

class ReadSlot extends Command.Service<ReadSlot>()('test/ReadSlot', {
  success: ProbeMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const slot = yield* ProbeSlot
      return () =>
        Effect.map(slot.get, (maybeHandle) =>
          ProbeMessage.CompletedReadSlot({ seen: Option.getOrElse(maybeHandle, () => 'nothing') })
        )
    })
  )
}

/** A card that files its own id as its handle, and reads back whatever its slot holds. */
const Probe = Html.component({
  name: 'Probe',
  props: Schema.Struct({ id: Schema.String }),
  model: Schema.Struct({ seen: Schema.String }),
  message: ProbeMessage,
})
  .make({
    init: () => ({ seen: '' }),
    update: {
      ClickedFill: ($) => $.run(FillSlot.make({ handle: $.props.id })),
      ClickedRead: ($) => $.run(ReadSlot.make()),
      CompletedReadSlot: ($, { seen }) => $.evolve({ seen }),
    },
    view: (h, model) =>
      h.div(
        h.button.on('click', ProbeMessage.ClickedFill()).children(`Fill ${h.props.id}`),
        h.button.on('click', ProbeMessage.ClickedRead()).children(`Read ${h.props.id}`),
        h.output.attr('aria-label', `Seen by ${h.props.id}`).children(model.seen)
      ),
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(FillSlot.layer, ReadSlot.layer).pipe(Layer.provideMerge(ProbeSlot.layer)),
      { local: true }
    )
  )

const CardsMessage = UiSchema.TaggedEnum({ ClickedToggleA: {} })

const Cards = Html.component({
  name: 'Cards',
  model: Schema.Struct({ isAShown: Schema.Boolean }),
  message: CardsMessage,
}).make({
  init: () => ({ isAShown: true }),
  update: { ClickedToggleA: ($) => $.evolve({ isAShown: (shown) => !shown }) },
  view: (h, model) =>
    h.div(
      h.button.on('click', CardsMessage.ClickedToggleA()).children('Toggle a'),
      model.isAShown && Probe(h, { key: 'a', props: { id: 'a' } }),
      Probe(h, { key: 'b', props: { id: 'b' } })
    ),
})

const button = (name: string) => HtmlLocator.role('button', { name })
const seen = (id: string) => Locator.attr('aria-label', `Seen by ${id}`)

describe('makeChannelHandleSlot', () => {
  it.effect('holds a handle while its scope lives, and only clears its own', () =>
    Effect.gen(function* () {
      const slot = yield* makeChannelHandleSlot<string>()
      assert.deepStrictEqual(yield* slot.get, Option.none())

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* slot.publish('feed one')
          assert.deepStrictEqual(yield* slot.get, Option.some('feed one'))
        })
      )
      assert.deepStrictEqual(yield* slot.get, Option.none())

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* slot.publish('feed one')
          yield* slot.set('feed two')
        })
      )
      assert.deepStrictEqual(yield* slot.get, Option.some('feed two'))
      yield* slot.clear
      assert.deepStrictEqual(yield* slot.get, Option.none())
    })
  )

  it.effect('provided { local: true }, each card has a slot of its own, built at mount', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Cards, {})
      yield* play.click(button('Fill a'))
      yield* play.click(button('Read b'))
      yield* play.expect(seen('b')).toHaveText('nothing')
      yield* play.click(button('Read a'))
      yield* play.expect(seen('a')).toHaveText('a')

      yield* play.click(button('Fill b'))
      yield* play.click(button('Read a'))
      yield* play.click(button('Read b'))
      yield* play.expect(seen('a')).toHaveText('a')
      yield* play.expect(seen('b')).toHaveText('b')

      // Unmounting a card releases its slot; mounted again, it starts empty.
      yield* play.click(button('Toggle a'))
      yield* play.click(button('Toggle a'))
      yield* play.click(button('Read a'))
      yield* play.expect(seen('a')).toHaveText('nothing')
      yield* play.click(button('Read b'))
      yield* play.expect(seen('b')).toHaveText('b')
    }).pipe(Effect.provide(TestHost.layer()))
  )
})
