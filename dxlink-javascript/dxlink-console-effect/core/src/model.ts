import { UiSchema } from 'effect/ui'
import { Option, Schema } from 'effect'

import { DXLinkAuthState, DXLinkConnectionState } from '@dxfeed/dxlink-api'

import { ConsoleConfig } from './domain/config'
import { ErrorLog, ReportedError } from './domain/error'

export const ConnectionState = Schema.Enum(DXLinkConnectionState)
export const AuthState = Schema.Enum(DXLinkAuthState)

/** What the client reports about an established connection. */
export const ConnectionDetails = Schema.Struct({
  clientVersion: Schema.String,
  maybeServerVersion: Schema.Option(Schema.String),
  maybeServerKeepaliveTimeout: Schema.Option(Schema.Finite),
})
export type ConnectionDetails = typeof ConnectionDetails.Type

/** Everything a client is built from. A session's parameters never change. */
export const ClientParams = Schema.Struct({
  url: Schema.String,
  keepaliveInterval: Schema.Finite,
  keepaliveTimeout: Schema.Finite,
  acceptKeepaliveTimeout: Schema.Finite,
})
export type ClientParams = typeof ClientParams.Type

/**
 * The client's connection, read off the client when its connection state changed. Details
 * exist only while a connection does, so they are dropped rather than reported stale.
 */
export const ClientStatus = Schema.Struct({
  connection: ConnectionState,
  maybeDetails: Schema.Option(ConnectionDetails),
})
export type ClientStatus = typeof ClientStatus.Type

/**
 * What a session tells the console about its connection: as much as the connection panel
 * draws. `isAuthorized` is whether the client is authorized right now, which enables the
 * add-channel buttons.
 */
export const ConnectionSummary = Schema.Struct({
  connection: ConnectionState,
  maybeDetails: Schema.Option(ConnectionDetails),
  isAuthorized: Schema.Boolean,
})
export type ConnectionSummary = typeof ConnectionSummary.Type

/** What the console assumes about a session that has not reported yet: it is connecting. */
export const connectingSummary = (): ConnectionSummary => ({
  connection: DXLinkConnectionState.CONNECTING,
  maybeDetails: Option.none(),
  isAuthorized: false,
})

/**
 * The session the console has open, if any: one client, from the Connect that created it to
 * the Disconnect — or the next Connect — that ends it. Reconnecting keeps the session: the
 * same client re-opens its own channels.
 *
 * `sessionId` keys the `Session` component that owns the client, so connecting again always
 * mounts a fresh `Session` and with it a fresh client, even with identical parameters. Every
 * event the console takes from a session carries its id, and one from any other session is
 * ignored.
 *
 * A session whose connection is `NOT_CONNECTED` is lost: the client only gets there once it
 * has given up reconnecting, since the console never disconnects a client it keeps.
 */
export const Session = UiSchema.TaggedEnum({
  Idle: {},
  Open: {
    sessionId: Schema.Finite,
    params: ClientParams,
    connection: ConnectionSummary,
  },
})
export type Session = typeof Session.Type

export const ConnectionField = Schema.Literals([
  'Url',
  'KeepaliveInterval',
  'KeepaliveTimeout',
  'AcceptKeepalive',
])
export type ConnectionField = typeof ConnectionField.Type

/** The connection form, as typed: drafts stay strings until Connect reads them. */
export const ConnectionForm = Schema.Struct({
  url: Schema.String,
  keepaliveInterval: Schema.String,
  keepaliveTimeout: Schema.String,
  acceptKeepalive: Schema.String,
})
export type ConnectionForm = typeof ConnectionForm.Type

/**
 * One channel card, as the console lists it.
 *
 * `config` is the plugin's own config, encoded as JSON by the plugin's Request and decoded by
 * its Channel: core never looks inside it, which keeps every service's types out of core.
 */
export const ChannelEntry = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  config: Schema.Json,
})
export type ChannelEntry = typeof ChannelEntry.Type

/**
 * The configuration profile the console is mounted with.
 *
 * It is read two ways. As a **seed**: the connection form's URL and keepalive drafts are taken
 * from it once, when the console mounts, and a later change to them is not applied to a form
 * the user may already have edited. As **live** data: the pinned fields (`locked`) and the
 * offered channel kinds (`maybeChannelKinds`) are read on every render, so a host that changes
 * them sees the change at once.
 */
export const ConsoleProps = Schema.Struct({ config: ConsoleConfig })
export type ConsoleProps = typeof ConsoleProps.Type

export const ConsoleModel = Schema.Struct({
  form: ConnectionForm,
  session: Session,
  lastSessionId: Schema.Finite,
  /** The connection's errors. */
  errorLog: ErrorLog,
  isErrorListOpen: Schema.Boolean,
  /** The channel cards of the current session, in the order they were opened. */
  cards: Schema.Array(ChannelEntry),
  nextChannelId: Schema.Finite,
  /** The plugin whose request the dialog shows, kept while the dialog closes. */
  maybeRequestKind: Schema.Option(Schema.String),
  isRequestDialogOpen: Schema.Boolean,
})
export type ConsoleModel = typeof ConsoleModel.Type

export const ConsoleMessage = UiSchema.TaggedEnum({
  UpdatedConnectionField: { field: ConnectionField, value: Schema.String },
  ClickedConnect: {},
  ClickedDisconnect: {},
  ChangedSessionConnection: { sessionId: Schema.Finite, connection: ConnectionSummary },
  ReportedSessionError: { sessionId: Schema.Finite, error: ReportedError },
  FailedOpenSession: { sessionId: Schema.Finite, reason: Schema.String },
  FailedSessionChannel: {
    sessionId: Schema.Finite,
    channelId: Schema.String,
    reason: Schema.String,
  },
  FailedSession: { sessionId: Schema.Finite, reason: Schema.String },
  CompletedStampError: { error: ReportedError },
  RequestedOpenConnectionErrors: {},
  RequestedCloseConnectionErrors: {},
  ClickedClearConnectionErrors: {},
  ClickedAddChannel: { kind: Schema.String },
  RequestedCloseRequestDialog: {},
  RequestedOpenChannel: { kind: Schema.String, config: Schema.Json },
  RequestedCancelChannelRequest: {},
})
export type ConsoleMessage = typeof ConsoleMessage.Type
