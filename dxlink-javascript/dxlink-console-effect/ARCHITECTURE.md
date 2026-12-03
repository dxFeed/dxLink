# dxlink-debug-console-effect — Architecture

The dxLink debug console built on [Effect UI](https://ui.effect.website) (`effect/ui`): The Elm
Architecture on Effect, with a Model, `update` and `view` per component. It offers the FEED, DOM and RPC channel services and mirrors the package layout of
the React console in [`../dxlink-console`](../dxlink-console), which stays the home of INDICHART.

Effect UI ships inside the `effect` package (`effect/ui`, `effect/ui/html`, `effect/ui/kit` and
their `testing` modules) and is marked unstable. Its conventions are in Effect's guides,
`node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/src/90_ui/`; for running and
checking this console see [README.md](./README.md).

```
VIEW      pure functions (h, Model) → Html        wire Messages, never run effects
UPDATE    pure functions ($, Message) → Model + Commands + events
RUNTIME   Commands · Subscriptions · mounts · component Layers   — the only place effects run
MODEL     @dxfeed/dxlink-api — DXLinkWebSocketClient, DXLinkFeed, …  (listener API)
```

## 1. Components, and nothing live in a Model

Every piece of state belongs to the component that changes it, and a component's Model holds
plain data only: what can be rendered, compared, logged and replayed by the DevTools. A dxLink
object is none of those things, so no client, feed or call is ever a Model field. Each lives in
a service whose lifetime the runtime ties to a component:

| Live object                       | Home                                                                                                   | Lifetime                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `DXLinkWebSocketClient`           | the `DxLinkClient` service, a Layer the `Session` component builds from its props                      | while that Session is mounted                           |
| a channel's feed / DOM / RPC call | the scope of the channel's `live` Subscription; Commands find it in the card's own `ChannelHandleSlot` | until protocol termination, card closure or session end |
| a loaded protobuf registry (RPC)  | a store the RPC plugin creates once and shares between its Request and Channel                         | the most recently loaded few                            |
| a dxcharts-lite chart             | the chart custom element, which draws the complete candle series from the channel Model                | while the element is connected                          |

Nothing in an `update` opens or closes any of them. The tree says what should exist — a session,
an open card — and the runtime makes it so: unmounting a component closes the Layers it built and
interrupts its Subscriptions. Everything those objects report comes back as Messages.

```
App (app)            theme, app bar; the configuration profile as props
└─ Console (core)    connection form, which session is open, the card list, the request dialog
   ├─ request dialog  each plugin's Request, a bound child that lives as long as the Console
   └─ Session (core)  keyed by session id; provides DxLinkClient; status, Reconnect, token form
      └─ one Channel per card, keyed by card id — each a failure boundary
```

## 2. Session and gating

`Console`'s session is a tagged union — `Idle | Open { sessionId, params, connection }` — and
`Session` is rendered while it is Open, under the key of its `sessionId`. `Session` is provided
its client with `Component.provide` from a function of its props, so the client is acquired
when the Session mounts and released when it unmounts. **Connect** issues a new session id,
which is a new key and therefore a fresh client; **Disconnect** stops rendering the Session,
which releases the client and every channel below it in one step. Connect is enabled only
when every keepalive draft is a whole number of seconds a timer can wait (1 to 2147483); a
draft that is not says so under its field.

**The Session owns what is live.** Its Model holds the client's status, the auth state the
client reported for the current connection, and whether it was ever authorized. It draws the
live part of the connection under the console's panel — the versions, **Reconnect**, and the
token form — and its Commands read `DxLinkClient` from their environment. Reconnect is a
Command on the same client, under the same key. The token form is `AuthForm`, a leaf component
of its own, because a `Redacted` in a component's state keeps that state out of history: the
token is `Redacted` in its Model, its Message and the Command that sends it, so the DevTools
record a placeholder, and the draft is cleared once the client has taken it.

The client's listeners are attached before it is asked to connect, into a queue the Session
drains, so what `connect` reports at once — an invalid URL — is not lost. A synchronous burst of
reports reaches `update` as one message.

What the Session shows follows from its Model:

- connected, and the server reported UNAUTHORIZED or AUTHORIZING since the connection last
  changed → the token form. This includes a token rejected after the session was authorized.
- authorized, now or earlier in this session → the channels area. It stays through a
  reconnect, when the same client re-opens its channels itself, so the open cards are kept;
  the add-channel buttons wait until the client is authorized again.
- no auth report for this connection yet → neither. The client's getter answers UNAUTHORIZED
  before the server says anything, so a server that needs no token never flashes a form.

The Session tells the Console only what the Console holds: a compact connection summary for
its panel (state, versions, whether the client is authorized now), errors for the connection
log, a client that could not be built, and a failed channel. Each event carries the session's
id, and the Console ignores one from a session it no longer has open. A session whose client
reports `NOT_CONNECTED` has given up reconnecting: the panel says **Connection lost**, and
Connect starts a fresh session, which drops the cards.

The card list is Console's, a controlled prop of Session, because the request dialog that adds
cards outlives any one session. Connect and Disconnect clear it. If the Session component itself
fails, the console returns to Idle and logs the failure with its cause.

## 3. Package layout

```
dxlink-javascript/dxlink-console-effect/
  ARCHITECTURE.md · README.md · AGENTS.md

  core/        @dxfeed/dxlink-console-effect-core          no market-data anything
    src/index.ts             # the public surface: console, plugin contract, host API, profile
    console.ts · model.ts    # makeConsole — the Console component for a set of plugins
    session.ts · authForm.ts # the Session component and its token form
    client.ts                # the DxLinkClient service and the Layer that builds a session's client
    channel/                 # plugin.ts (contract) · live.ts · card.ts · handleSlot.ts
    domain/                  # config (profile) · error (error log) · parameters — pure, with tests
    view/                    # connection panel · auth panel · channels area
    kit.ts · kit/            # the console's look, as view functions shared with the plugins

  market-data/ @dxfeed/dxlink-console-effect-market-data   dxcharts-lite
    src/index.ts             # both plugins; the /feed and /dom subpaths expose one at a time
    feed/ · dom/ · lib/      # each plugin: request/ and channel/ components, domain/, live handles

  rpc/         @dxfeed/dxlink-console-effect-rpc           @bufbuild/protobuf · dxlink-protobuf-es
    src/                     # request/ and channel/ components, domain/, the registry store

  app/         @dxfeed/dxlink-debug-console-effect         the app; composes all of the above
    index.html · vite.config.ts
    src/       entry.ts · main.ts · channels.ts · theme.ts · styles.css
               · consoleConfig.ts          # resolves the profile + the RPC descriptor settings
               · consoleConfigSources.ts   # parses window.__DXLINK_CONFIG__ and location.search
               · connectionUrl.ts          # derives / chooses the WebSocket URL
```

Dependency direction is acyclic and enforced by the package boundary: `app → {market-data, rpc}
→ core`. All four packages are private and consumed **as source** (`exports` point at
`src/index.ts`): there is no build step between them, and Tailwind reads their class names from
`src`.

Each package has its own `tsconfig.json`, `.oxlintrc.json` and `vitest.config.ts`. Effect UI has
no lint preset, and every Effect UI API is marked experimental, so the Effect language service's
`experimental-api-usage` diagnostic is off. Formatting is the repository's Prettier.

## 4. Channel plugins

`makeConsole(plugins)` builds the console for a set of channel services. The channels area
knows nothing about FEED, DOM or RPC; each service is a `ChannelPlugin`
(`core/src/channel/plugin.ts`) of two components whose props and events core defines:

|                              |                                                                                                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`, `label`, `iconPath`  | the add-button and the channel title                                                                                                                              |
| `dialogTitle`, `dialogWidth` | the request dialog                                                                                                                                                |
| `Request`                    | the request form; emits `RequestedOpen({ config })` from its own "Open channel" button, enabled exactly when the form can produce a config, and `RequestedCancel` |
| `Channel`                    | one open channel, props `{ channelId, config }`; requires only `DxLinkClient`                                                                                     |

The registry is a plain array: the only value whose type differs between plugins is the config,
and it crosses from Request to Channel as JSON, encoded and decoded with the plugin's own Schema
(`makeChannelConfig`). A config that cannot be decoded fails that channel alone.

**A channel owns its card.** The Channel draws the whole card through `Kit.ChannelCard` — header,
status chip, parameters, error center, collapse and close — and keeps the card state in its own
Model, `Open | Closed`, each `{ isExpanded, isErrorListOpen }`. Closing is terminal: the live work
stops, and the card stays as a read-only record — parameters, error list, and the body the
plugin draws for a closed card, which shows what the channel received and no control that acts
on it — that still collapses and expands. Every Channel is a failure boundary; a channel that fails shows
`Kit.FailedChannelCard` and the failure is logged in the connection's error log.

**Live channels.** A plugin describes the live side of a channel as a `ChannelConnect`: a scoped
Effect that acquires the dxLink object with `Effect.acquireRelease`, wires its listeners, and
reports everything through an `emit` callback — the result of opening, state, data, errors. The
plugin shapes what it emits, batching high-frequency data so `update` and the view run a few
times a second rather than once per event, and stamping errors with the time they were observed.

`channelLive` (`core/src/channel/live.ts`) turns a `ChannelConnect` into the channel's `live`
Subscription, which the Channel lists only while its card is open and the protocol channel needs
work. Unlisting it — closing the card, the protocol ending — or unmounting the Channel interrupts
it and closes its scope; a connector that finishes on its own is not restarted. A defect becomes
the channel's own message, and each plugin closes the card and logs the error on it. Opening or
closing one channel never restarts another's Subscription.

Commands that act on an open channel — add a subscription, configure, send — are
`Command.Service`s that find its object in a `ChannelHandleSlot`, a card-local slot that
`connect` `publish`es the object into for as long as its scope lives. Each plugin provides the
slot and its Commands' Layers on its own Channel component with `{ local: true }`, which builds
them once per card and releases them when it unmounts, so a Command reads the card that issued
it without a channel id, and the app provides no channel services.

**Two filters, doing different jobs.** The registered plugins say which services exist in this
build, and the profile's channel kinds (§5) say which of those this deployment offers. The
second filters add-buttons only — an already-open channel keeps rendering.

## 5. Configuration profile

What a deployment can decide about a console before anyone opens it lives in one
`ConsoleConfig` (`core/src/domain/config.ts`): the WebSocket URL, the keepalive timings, which channel
services are on offer, and which of those values the user may not change. Anything one channel
service needs is that plugin's option instead — the RPC descriptor-set URL is resolved in
`app/src/consoleConfig.ts` and handed to `rpcChannelPlugin()`.

It reaches the `Console` component as its `config` prop. The URL and keepalive values are a
**seed**: they fill the connection form once, at mount, and are never written back. `locked` and
the channel kinds are **live**: they are read on every render. A locked field
renders read-only rather than hidden, because in a debug console the endpoint you are talking
to is worth seeing even when you cannot change it.

Four sources, later winning:

```
built-in defaults  ←  app defaults  ←  window.__DXLINK_CONFIG__  ←  location.search
   (keepalive only:      (the URL:          (what a gateway            (?ws= &
    no URL, no           derived from       substituted into            descriptors= &
    service list)        the location,      index.html)                 channels=)
                         dev relay in
                         development)
```

Two rules make locking mean something: **only the injected config can lock**, and **a locked
field ignores its query parameter**. Both are structural in `resolveConsoleConfig`, which takes
every source already parsed.

**Core merges; app parses.** Reading `window.__DXLINK_CONFIG__` or a query string is a
standalone-deployment concern, so both readers live in `app/src/consoleConfigSources.ts`, and
`app/src/entry.ts` is the only module that touches globals or `import.meta.env`. The sources
decide two things there: which plugins exist and with what options, which is composition, and
the profile, which is the console's outside data and so travels as a prop.

## 6. Theming

Colours are Tailwind utilities in light and dark pairs, selected by a `dark` class on an
ancestor (`@custom-variant dark` in `app/src/styles.css`). The page owns the mode: the app's
root element carries the class, and the console — which sets none itself — only follows it.
The app keeps the user's choice (System / Light / Dark) in `localStorage`, reads it before the
first render as the `initialThemeMode` prop, and follows the OS preference with
`HtmlSubscription.onMediaQuery`.

Floating panels — the error list, and the option lists of `Kit.ListboxField` and
`Kit.ComboboxField` — are `effect/ui/kit` popups in the browser's top layer. They keep their
place in the document, so they are descendants of the app's root element and follow its `dark`
class like everything else.

`core/src/kit.ts` holds the palette and every shared control, so core and the channel packages
read as one surface. The console packages are consumed as source, so `styles.css` names their
`src` directories as Tailwind sources.
