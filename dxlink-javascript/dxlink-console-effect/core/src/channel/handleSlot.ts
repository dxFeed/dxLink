import { Effect, Option, Ref, type Scope } from 'effect'

/**
 * The live dxLink object of one channel card, as its Commands find it.
 *
 * A Model holds only what can be rendered and replayed, so the object behind a channel — a
 * feed, a DOM, a call — is kept here instead. Each card has a slot of its own: the plugin
 * provides it on its Channel component with `{ local: true }`, which builds the Layer once per
 * Channel instance, at mount, and releases it when the card unmounts. So a Command reads the
 * object of the card that issued it without naming the card, and two cards never see each
 * other's.
 *
 * The channel's `connect` Effect `publish`es the object once it is open: it is set for as
 * long as the scope of `channelLive` lives, and cleared when that scope closes. A Command
 * reads it with `get`, and finds `None` while the channel is not connected.
 *
 * A plugin declares a service for its slot and provides it, with the Commands that read it,
 * in one per-card Layer:
 *
 * ```ts
 * class DomHandle extends Context.Service<DomHandle, ChannelHandleSlot<DXLinkDom>>()(
 *   '@dxfeed/dxlink-console-effect-market-data/dom/DomHandle'
 * ) {
 *   static readonly layer = Layer.effect(DomHandle, Effect.map(makeChannelHandleSlot<DXLinkDom>(), DomHandle.of))
 * }
 *
 * // connect: once the protocol channel is open
 * yield* (yield* DomHandle).publish(dom)
 *
 * // a Command, reading the issuing card's object
 * static readonly layer = this.toLayer(Effect.gen(function* () {
 *   const slot = yield* DomHandle
 *   return (args) => Effect.flatMap(slot.get, Option.match({ onNone: …, onSome: (dom) => … }))
 * }))
 *
 * export const DomChannel = DomChannelNoDeps.pipe(
 *   Component.provide(ConfigureDomChannel.layer.pipe(Layer.provideMerge(DomHandle.layer)), {
 *     local: true,
 *   })
 * )
 * ```
 */
export type ChannelHandleSlot<Handle> = Readonly<{
  /** Put the card's object in the slot, replacing whatever was there. */
  set: (handle: Handle) => Effect.Effect<void>
  /** The card's object, `None` while the channel is not connected. */
  get: Effect.Effect<Option.Option<Handle>>
  /** Empty the slot. */
  clear: Effect.Effect<void>
  /**
   * Set the slot for as long as the current scope lives — the scope `channelLive` runs
   * `connect` in — and clear it when the scope closes, unless another object has replaced it
   * meanwhile.
   */
  publish: (handle: Handle) => Effect.Effect<void, never, Scope.Scope>
}>

/** An empty slot for one card's live object. */
export const makeChannelHandleSlot = <Handle>(): Effect.Effect<ChannelHandleSlot<Handle>> =>
  Effect.map(Ref.make(Option.none<Handle>()), (slot): ChannelHandleSlot<Handle> => {
    const set = (handle: Handle) => Ref.set(slot, Option.some(handle))

    return {
      set,
      get: Ref.get(slot),
      clear: Ref.set(slot, Option.none()),
      publish: (handle) =>
        Effect.acquireRelease(set(handle), () =>
          Ref.update(slot, (current) =>
            Option.exists(current, (held) => held === handle) ? Option.none() : current
          )
        ),
    }
  })
