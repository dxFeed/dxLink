import { Effect, HashMap, type Option, Ref } from 'effect'

/**
 * The live objects behind a plugin's open channels, as its Commands find them.
 *
 * A Model holds only what can be rendered and replayed, so the dxLink object of a channel —
 * a feed, a call — is kept here instead, addressed by the id of the channel's card. The
 * channel's `connect` Effect `put`s it once it is open and `take`s it in the finalizer that
 * closes it; a Command looks it up with `get` to act on it, and finds `None` when the channel
 * is not connected.
 *
 * A plugin declares a service for it and provides its Layer on its Channel component, together
 * with its Commands:
 *
 * ```ts
 * class DomHandles extends Context.Service<DomHandles, ChannelHandles<DomHandle>>()(
 *   '@dxfeed/dxlink-console-effect-market-data/dom/DomHandles'
 * ) {
 *   static readonly layer = Layer.effect(
 *     DomHandles,
 *     Effect.map(makeChannelHandles<DomHandle>(), DomHandles.of)
 *   )
 * }
 * export const DomChannel = DomChannelNoDeps.pipe(
 *   Component.provide(ConfigureDomChannel.layer.pipe(Layer.provideMerge(DomHandles.layer)))
 * )
 * ```
 *
 * A Layer value is built once per session and shared by the plugin's channels in it, so the
 * live side and every Command see the same instance.
 */
export type ChannelHandles<Handle> = Readonly<{
  put: (channelId: string, handle: Handle) => Effect.Effect<void>
  get: (channelId: string) => Effect.Effect<Option.Option<Handle>>
  /** Remove a handle and return it. `None` when it was already taken. */
  take: (channelId: string) => Effect.Effect<Option.Option<Handle>>
}>

export const makeChannelHandles = <Handle>(): Effect.Effect<ChannelHandles<Handle>> =>
  Effect.map(Ref.make(HashMap.empty<string, Handle>()), (handles): ChannelHandles<Handle> => ({
    put: (channelId, handle) => Ref.update(handles, HashMap.set(channelId, handle)),
    get: (channelId) => Effect.map(Ref.get(handles), HashMap.get(channelId)),
    take: (channelId) =>
      Ref.modify(handles, (current) => [
        HashMap.get(current, channelId),
        HashMap.remove(current, channelId),
      ]),
  }))
