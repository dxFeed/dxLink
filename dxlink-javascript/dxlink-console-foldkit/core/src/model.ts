import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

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

/** The client's own view of its connection, as its listeners last reported it. */
export const ClientStatus = Schema.Struct({
  connection: ConnectionState,
  /**
   * `None` until the server has said: a server that needs no authorization must not flash a
   * token form while the connection is still being established.
   */
  maybeAuth: Schema.Option(AuthState),
  maybeDetails: Schema.Option(ConnectionDetails),
})
export type ClientStatus = typeof ClientStatus.Type

/**
 * One client, from the Connect that created it to the Disconnect — or the next Connect —
 * that ends it. Reconnecting keeps the session: the same client re-opens its own channels.
 *
 * `sessionId` keys the `Session` component that owns the client, so connecting again always
 * mounts a fresh `Session` and with it a fresh client, even with identical parameters.
 */
export const Session = UiSchema.TaggedEnum({
  Idle: {},
  /** The client is being built; it has not reported a status yet. */
  Opening: { sessionId: Schema.Finite, params: ClientParams },
  Open: {
    sessionId: Schema.Finite,
    params: ClientParams,
    status: ClientStatus,
    /**
     * Whether this client has ever been authorized. Stays `true` through a reconnect, so the
     * channels area survives the connection and auth flicker.
     */
    hasAuthorized: Schema.Boolean,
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
 * The configuration profile the console is mounted with. The connection form is seeded from
 * it once, when the console mounts; the pinned fields and the offered channel kinds are read
 * from it on every render.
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
  authToken: Schema.Redacted(Schema.String),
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
  ClickedReconnect: {},
  ClickedDisconnect: {},
  SucceededReconnectClient: {},
  FailedReconnectClient: { error: ReportedError },
  ChangedSessionStatus: { status: ClientStatus },
  ChangedSessionAuth: { auth: AuthState },
  ReportedSessionError: { error: ReportedError },
  FailedOpenSession: { reason: Schema.String },
  FailedSessionChannel: { channelId: Schema.String, reason: Schema.String },
  FailedSession: { reason: Schema.String },
  CompletedStampError: { error: ReportedError },
  RequestedOpenConnectionErrors: {},
  RequestedCloseConnectionErrors: {},
  ClickedClearConnectionErrors: {},
  UpdatedAuthToken: { value: Schema.Redacted(Schema.String) },
  SubmittedAuthToken: {},
  SucceededSetAuthToken: {},
  FailedSetAuthToken: { error: ReportedError },
  ClickedAddChannel: { kind: Schema.String },
  RequestedCloseRequestDialog: {},
  RequestedOpenChannel: { kind: Schema.String, config: Schema.Json },
  RequestedCancelChannelRequest: {},
})
export type ConsoleMessage = typeof ConsoleMessage.Type
