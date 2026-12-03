import { Array, Context, Effect, Layer, Option, Ref, Schema, pipe } from 'effect'

import type { DescMethod, DescService, FileRegistry, Message } from '@bufbuild/protobuf'
import { type ChannelHandleSlot, makeChannelHandleSlot } from '@dxfeed/dxlink-console-effect-core'

import type { CallFailure } from './call'

/**
 * How many registries the store keeps addressable. The request form refers to the one it
 * loaded last, and a call resolves its descriptors once, as it opens, so only the most
 * recent few can still be asked for.
 */
export const MAX_RETAINED_REGISTRIES = 4

/**
 * The registries built from the descriptor sets loaded so far, each under its own identity.
 *
 * A registry is a graph of live descriptor objects, so it is kept here rather than in a
 * Model. A Model holds a plain summary of one registry together with that registry's
 * identity, and every Command that needs the real thing asks for it by that identity. A
 * summary and the registry it is resolved against therefore always describe the same
 * descriptor set, or the registry is reported as gone.
 */
export type RegistryStore = Readonly<{
  /**
   * Retain a registry and return the identity it is addressable by. An identity is issued
   * once and never reused; the oldest registries beyond {@link MAX_RETAINED_REGISTRIES} are
   * dropped.
   */
  add: (registry: FileRegistry) => Effect.Effect<number>
  /** `None` for an identity that was never issued or whose registry is not retained. */
  get: (registryId: number) => Effect.Effect<Option.Option<FileRegistry>>
}>

/**
 * The registry store, as the request form and the channels both reach it.
 *
 * The form that loads a descriptor set and the channel that calls a method of it live under
 * different parents, so one store is made per plugin and handed to both with {@link layerOf}:
 * a Layer built by each of them would give each a store of its own.
 */
export class RpcRegistry extends Context.Service<RpcRegistry, RegistryStore>()(
  '@dxfeed/dxlink-console-effect-rpc/RpcRegistry'
) {
  static readonly layerOf = (store: RegistryStore): Layer.Layer<RpcRegistry> =>
    Layer.succeed(RpcRegistry, store)
}

type RetainedRegistry = Readonly<{ registryId: number; registry: FileRegistry }>

type Retained = Readonly<{
  nextRegistryId: number
  /** Newest first. */
  registries: ReadonlyArray<RetainedRegistry>
}>

/**
 * A store of its own, for one plugin.
 *
 * The plugin is composed synchronously, before any Effect runs, and the store has to exist by
 * then so its request form and its channels can share it; hence `Ref.makeUnsafe`.
 */
export const makeRegistryStore = (): RegistryStore => {
  const ref = Ref.makeUnsafe<Retained>({ nextRegistryId: 1, registries: [] })

  const add = Effect.fn('RpcRegistry.add')(function* (registry: FileRegistry) {
    return yield* Ref.modify(ref, ({ nextRegistryId, registries }): [number, Retained] => [
      nextRegistryId,
      {
        nextRegistryId: nextRegistryId + 1,
        registries: pipe(
          registries,
          Array.prepend({ registryId: nextRegistryId, registry }),
          Array.take(MAX_RETAINED_REGISTRIES)
        ),
      },
    ])
  })

  const get = Effect.fn('RpcRegistry.get')(function* (registryId: number) {
    const { registries } = yield* Ref.get(ref)

    return pipe(
      registries,
      Array.findFirst((retained) => retained.registryId === registryId),
      Option.map((retained) => retained.registry)
    )
  })

  return RpcRegistry.of({ add, get })
}

/** A method that cannot be resolved; `message` says why, in words for the user. */
export class MethodNotAvailable extends Schema.TaggedError<MethodNotAvailable>()(
  'MethodNotAvailable',
  { message: Schema.String }
) {}

/** A method as a Model names it: the registry it was summarized from, and where it is there. */
export type MethodAddress = Readonly<{
  registryId: number
  serviceName: string
  /** ECMAScript name of the method, as `DescService.method` keys it. */
  methodLocalName: string
}>

export const REGISTRY_NOT_RETAINED =
  'The service definitions this request was written against are no longer loaded. Load them again.'

/**
 * The live descriptors of a method, from the registry its address names. Fails when that
 * registry is not retained, rather than answering from whichever registry was loaded last.
 */
export const resolveMethod = Effect.fn('resolveMethod')(function* ({
  registryId,
  serviceName,
  methodLocalName,
}: MethodAddress): Effect.fn.Return<
  Readonly<{ service: DescService; method: DescMethod }>,
  MethodNotAvailable,
  RpcRegistry
> {
  const store = yield* RpcRegistry
  const maybeRegistry = yield* store.get(registryId)
  if (Option.isNone(maybeRegistry)) {
    return yield* new MethodNotAvailable({ message: REGISTRY_NOT_RETAINED })
  }
  const service = maybeRegistry.value.getService(serviceName)
  const method = service?.method[methodLocalName]
  if (service === undefined || method === undefined) {
    return yield* new MethodNotAvailable({
      message: `The loaded definitions do not declare ${serviceName}/${methodLocalName}`,
    })
  }

  return { service, method }
})

/**
 * Where a request handed to a live call went. `seq` is its place among the call's requests,
 * the opening one first; `isOnWire` says whether it went out on the open channel, rather than
 * waiting for the channel to open.
 */
export type SendReceipt = Readonly<{ seq: number; isOnWire: boolean }>

/** One live call. */
export type CallHandle = Readonly<{
  /** The method being called; later requests of a bidirectional call are parsed against it. */
  method: DescMethod
  /** Send another request. `None` unless the method is bidirectional. */
  maybeSend: Option.Option<(message: Message) => Effect.Effect<SendReceipt, CallFailure>>
  /** Cancel the call, which releases its channel, whether or not ending its requests fails. */
  stop: Effect.Effect<void>
}>

/**
 * The live call of one RPC card. The Channel component provides it `{ local: true }`, with
 * the Commands that read it, so each card has its own; its `connect` publishes the call once
 * it is started, for as long as the live side runs.
 */
export class RpcHandle extends Context.Service<RpcHandle, ChannelHandleSlot<CallHandle>>()(
  '@dxfeed/dxlink-console-effect-rpc/RpcHandle'
) {
  static readonly layer: Layer.Layer<RpcHandle> = Layer.effect(
    RpcHandle,
    Effect.map(makeChannelHandleSlot<CallHandle>(), RpcHandle.of)
  )
}
