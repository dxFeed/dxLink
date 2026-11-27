import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import { DXLinkChannelState } from '@dxfeed/dxlink-api'
import { ChannelCard, ErrorLog } from '@dxfeed/dxlink-console-foldkit-core'

import { Book, Config } from '../domain'

export const ChannelState = Schema.Enum(DXLinkChannelState)

/** The configuration request as typed; a blank field asks for the server's default. */
export const AcceptForm = Schema.Struct({
  aggregationPeriod: Schema.String,
  depthLimit: Schema.String,
  orderFields: Schema.String,
})
export type AcceptForm = typeof AcceptForm.Type

/**
 * Where the channel is between the appearance of its card and the end of it.
 *
 * Everything the live channel reports, and the form that configures it, exists only while
 * there is a live channel to report or to configure: in `Opened`. `Closed` is final, and keeps
 * the protocol channel id as the record of which channel the card was.
 */
export const Lifecycle = UiSchema.TaggedEnum({
  Opening: {},
  Opened: {
    /** The protocol's own channel id. */
    protocolChannelId: Schema.Finite,
    /** The parameters the channel was actually opened with. */
    parameters: Schema.Record(Schema.String, Schema.String),
    /** The protocol state of the channel, which the client moves on its own on a reconnect. */
    channelState: Schema.Literals([DXLinkChannelState.REQUESTED, DXLinkChannelState.OPENED]),
    applied: Config.AppliedConfig,
    /** `None` until the first snapshot arrives. */
    maybeSnapshot: Schema.Option(Book.DomSnapshot),
    acceptForm: AcceptForm,
    /** Whether the Configuration section of the card is disclosed. */
    isConfigurationOpen: Schema.Boolean,
  },
  FailedToOpen: {},
  Closed: {
    maybeProtocolChannelId: Schema.Option(Schema.Finite),
    maybeSnapshot: Schema.Option(Book.DomSnapshot),
  },
})
export type Lifecycle = typeof Lifecycle.Type

export type Opened = typeof Lifecycle.cases.Opened.Type

export const DomChannelModel = Schema.Struct({
  /** What the channel was opened with; `None` when the card's config could not be read. */
  maybeConfig: Schema.Option(Config.DomConfig),
  lifecycle: Lifecycle,
  card: ChannelCard,
  errorLog: ErrorLog,
})
export type DomChannelModel = typeof DomChannelModel.Type
