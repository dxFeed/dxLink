/**
 * Public surface of the console core.
 *
 * Three groups: the console a host mounts, the channel-plugin contract, and the host API a
 * plugin builds on. Everything else in this package is internal — if a channel package needs
 * something that is not here, that is a boundary decision, not an import to reach for.
 */
export { makeConsole } from './console'
export { ConsoleProps } from './model'

// The channel-plugin contract.
export {
  ChannelProps,
  ChannelRequestEvents,
  defineChannelPlugin,
  makeChannelConfig,
} from './channel/plugin'
export type {
  ChannelComponent,
  ChannelConfigCodec,
  ChannelConnect,
  ChannelPlugin,
  ChannelRequestComponent,
  ChannelStatus,
  ChannelSummary,
  Tone,
} from './channel/plugin'
export { LIVE_BUFFER_SIZE, channelLive } from './channel/live'
export {
  ChannelCard,
  closeChannelCard,
  isChannelCardOpen,
  openChannelCard,
  toggleChannelCard,
  withChannelErrorList,
} from './channel/card'

// The host API a plugin reaches the connection and its own live channels through.
export { DxLinkClient } from './client'
export type { DxLinkClientService } from './client'
export { describeChannelParameters } from './domain/parameters'
export { makeChannelHandleSlot } from './channel/handleSlot'
export type { ChannelHandleSlot } from './channel/handleSlot'

// The errors of one scope, as every channel keeps them.
export {
  ErrorLog,
  MAX_ERRORS,
  ReportedError,
  TimestampedError,
  clearErrors,
  emptyErrorLog,
  formatLocalTime,
  prependError,
  reportError,
} from './domain/error'

// The console's look, shared so a channel reads as part of the same surface.
export * as Kit from './kit'

// The configuration profile. Sources arrive already parsed — reading an injected global or a
// query string belongs to whoever owns the page, not here.
export {
  ConsoleConfig,
  ConsoleConfigLock,
  KeepaliveConfig,
  builtinConsoleConfig,
  isConsoleConfigLock,
  resolveConsoleConfig,
} from './domain/config'
export type { ConsoleConfigInput, ConsoleConfigSources } from './domain/config'

// The keepalive range the connection form accepts, for hosts that read keepalive settings.
export { MAX_KEEPALIVE_SECONDS } from './domain/connectionForm'
