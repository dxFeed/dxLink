import { type Component, UiSchema } from 'effect/ui'
import { type Effect, type Option, Schema, type Scope } from 'effect'

import type { DxLinkClient } from '../client'
import type { TimestampedError } from '../domain/error'

/** How a status chip is coloured. */
export type Tone = 'Neutral' | 'Success' | 'Warning' | 'Danger'

/** The state a channel reports in its card header. */
export type ChannelStatus = Readonly<{ label: string; tone: Tone }>

/**
 * What a channel says about itself in the header of its card, as `Kit.ChannelCard` draws it.
 */
export type ChannelSummary = Readonly<{
  subtitle: string
  maybeStatus: Option.Option<ChannelStatus>
  /**
   * Protocol channel id, for correlating a card with a protocol log. Distinct from the card's
   * own sequential number, and absent until the channel is opened.
   */
  maybeChannelId: Option.Option<number>
  /**
   * Parameters the channel was actually opened with, as `describeChannelParameters` renders
   * them. Empty until it is opened.
   */
  parameters: Readonly<Record<string, string>>
  /** Errors scoped to this channel — connection errors stay with the connection. */
  errors: ReadonlyArray<TimestampedError>
}>

/**
 * What a plugin's Request component tells the console.
 *
 * - `RequestedOpen`: open a channel with this config, encoded with the plugin's
 *   {@link makeChannelConfig} codec. The console adds a card and closes the dialog.
 * - `RequestedCancel`: close the dialog without opening anything.
 *
 * Draw both buttons with `Kit.RequestForm`.
 */
export const ChannelRequestEvents = UiSchema.TaggedEnum({
  RequestedOpen: { config: Schema.Json },
  RequestedCancel: {},
})
export type ChannelRequestEvents = typeof ChannelRequestEvents.Type

/**
 * The props of a plugin's Channel component.
 *
 * - `channelId`: the card's own sequential id, unique among the console's cards. The channel's
 *   live dxLink object needs no address: it is kept in a card-local `ChannelHandleSlot`.
 * - `config`: the config the plugin's Request emitted, as JSON. Decode it in `init` with the
 *   plugin's {@link makeChannelConfig} codec.
 */
export const ChannelProps = Schema.Struct({
  channelId: Schema.String,
  config: Schema.Json,
})
export type ChannelProps = typeof ChannelProps.Type

/**
 * A plugin's Request component: the form in the request dialog.
 *
 * It takes no props, provides its own Layers, and emits {@link ChannelRequestEvents}. The
 * console keeps it alive between dialog opens, so a half-filled form survives closing the
 * dialog and several similar channels are quick to open.
 */
export type ChannelRequestComponent = Component.Mountable<{}, ChannelRequestEvents, never>

/**
 * A plugin's Channel component: one card.
 *
 * It takes {@link ChannelProps}, emits nothing, and requires {@link DxLinkClient} only: it
 * provides its own Layers (its Commands, its `ChannelHandleSlot`) with `Component.provide`,
 * the slot and the Commands that read it `{ local: true }` so each card gets its own. It
 * draws the whole card with `Kit.ChannelCard` and runs its live work with `channelLive`.
 * The console treats it as a failure boundary: a channel that fails shows a failed card and
 * its cause goes to the connection's error log.
 */
export type ChannelComponent = Component.Mountable<ChannelProps, never, DxLinkClient>

/**
 * One channel service, as the console sees it.
 *
 * The console knows nothing about FEED, DOM or RPC: it renders an add-button per registered
 * plugin, shows the plugin's Request in the request dialog, adds a card for each config the
 * Request emits, and renders the plugin's Channel for that card inside the session.
 */
export type ChannelPlugin = Readonly<{
  /**
   * Stable identifier for this service, unique among the registered plugins.
   *
   * Any string: core deliberately holds no list of known kinds, so a host can register a
   * service this package has never heard of.
   */
  kind: string
  /** Add-button label; also the channel title. */
  label: string
  /** SVG path data for a 24×24 outline icon; see `Kit.Icon`. */
  iconPath: string
  dialogTitle: string
  /** Widened for forms that need the room — the RPC form carries three panes. */
  dialogWidth: 'Narrow' | 'Wide'
  Request: ChannelRequestComponent
  Channel: ChannelComponent
}>

/**
 * Declare a channel plugin. `dialogWidth` defaults to `'Narrow'`.
 */
export const defineChannelPlugin = (
  plugin: Readonly<{
    kind: string
    label: string
    iconPath: string
    dialogTitle: string
    dialogWidth?: 'Narrow' | 'Wide'
    Request: ChannelRequestComponent
    Channel: ChannelComponent
  }>
): ChannelPlugin => ({
  kind: plugin.kind,
  label: plugin.label,
  iconPath: plugin.iconPath,
  dialogTitle: plugin.dialogTitle,
  dialogWidth: plugin.dialogWidth ?? 'Narrow',
  Request: plugin.Request,
  Channel: plugin.Channel,
})

/** How a plugin's config crosses from its Request to its Channel. */
export type ChannelConfigCodec<Config> = Readonly<{
  /** The config as the Request emits it in `RequestedOpen`. */
  encode: (config: Config) => Schema.Json
  /** The config a Channel was opened with, or `None` when `props.config` is not one. */
  decode: (config: Schema.Json) => Option.Option<Config>
}>

/**
 * The JSON codec of a plugin's config Schema, shared by its Request and its Channel.
 *
 * The Schema may hold anything with a JSON form (`Option`s included), since it is encoded
 * with `Schema.toCodecJson`.
 */
export const makeChannelConfig = <Config, Encoded>(
  schema: Schema.Codec<Config, Encoded>
): ChannelConfigCodec<Config> => {
  const json = Schema.toCodecJson(schema)
  const encode = Schema.encodeSync(json)
  const decode = Schema.decodeUnknownOption(json)

  return {
    encode: (config) => encode(config),
    decode: (config) => decode(config),
  }
}

/**
 * The live side of one channel.
 *
 * Open the protocol channel, emit its messages, and run its event consumer here. Core runs
 * this Effect in a scope of its own, through {@link channelLive}: the scope closes when the
 * Effect finishes, when the card stops asking for live work, or when the session ends, which
 * releases its handles and listeners. A defect anywhere in it becomes the channel's
 * `onDefect` message.
 */
export type ChannelConnect<Channel, ChannelMessage, Services = never> = (
  channel: Channel,
  emit: (message: ChannelMessage) => void
) => Effect.Effect<void, never, Scope.Scope | Services>
