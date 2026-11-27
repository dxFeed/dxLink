import { type ChannelPlugin, defineChannelPlugin } from '@dxfeed/dxlink-console-foldkit-core'

import { ICON_SWAP_HORIZONTAL, RPC_LABEL, makeRpcChannel } from './channel/component'
import { makeRpcRequest } from './request/component'
import { makeRegistryStore } from './service'

export type RpcChannelPluginOptions = Readonly<{
  /**
   * Descriptor-set endpoint the request form starts with.
   *
   * Supplied at composition rather than read from the console profile, which is why neither
   * the channels area nor the profile has to know that descriptor sets exist.
   */
  descriptorSetUrl?: string
  /**
   * Pin that endpoint: the field renders read-only, as a locked WebSocket URL does.
   *
   * Belongs here rather than in the profile's `locked` list for the same reason as the URL
   * itself — it is this service's setting, and core has no vocabulary for it.
   */
  locked?: boolean
}>

/**
 * The RPC service: call a method from a protobuf descriptor set.
 *
 * Each call makes the plugin's own registry store, which its request form loads descriptor
 * sets into and its channels resolve methods from, for as long as the plugin is registered.
 */
export const rpcChannelPlugin = (options: RpcChannelPluginOptions = {}): ChannelPlugin => {
  const store = makeRegistryStore()

  return defineChannelPlugin({
    kind: 'rpc',
    label: RPC_LABEL,
    iconPath: ICON_SWAP_HORIZONTAL,
    dialogTitle: 'New RPC channel',
    // NOTE: a service picker, a method picker, generated fields and a JSON editor; the other
    // services' forms are a handful of fields.
    dialogWidth: 'Wide',
    Request: makeRpcRequest(
      { descriptorSetUrl: options.descriptorSetUrl ?? '', isUrlLocked: options.locked ?? false },
      store
    ),
    Channel: makeRpcChannel(store),
  })
}
