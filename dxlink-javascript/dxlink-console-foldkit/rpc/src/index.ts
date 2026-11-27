/**
 * The RPC channel service: call a method of a protobuf service over a dxLink channel.
 *
 * Deliberately does not export the channel body or the request form — a host registers the
 * plugin, and core renders what the plugin names. The plugin provides its own services.
 */
export { rpcChannelPlugin } from './plugin'
export type { RpcChannelPluginOptions } from './plugin'
