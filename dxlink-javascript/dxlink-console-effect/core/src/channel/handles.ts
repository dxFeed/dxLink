import { Effect, MutableHashMap, type Option } from 'effect'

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
 * class DomHandles extends Context.Service<DomHandles, ChannelHandles<DomHandle>>()('DomHandles') {
 *   static readonly layer = Layer.effect(DomHandles, makeChannelHandles<DomHandle>())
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
  Effect.sync(() => {
    const handles = MutableHashMap.empty<string, Handle>()

    return {
      put: (channelId, handle) =>
        Effect.sync(() => {
          MutableHashMap.set(handles, channelId, handle)
        }),
      get: (channelId) => Effect.sync(() => MutableHashMap.get(handles, channelId)),
      take: (channelId) =>
        Effect.sync(() => {
          const maybeHandle = MutableHashMap.get(handles, channelId)
          MutableHashMap.remove(handles, channelId)

          return maybeHandle
        }),
    }
  })
