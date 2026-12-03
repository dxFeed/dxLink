# CONTEXT

dxLink JavaScript API

## Public API naming

- Public interfaces and types are prefixed with `DXLink` to minimize symbol collisions in consumer code.

## Constants style

- Prefer `as const` for constants where literal narrowing is useful.
- Name constants in `UPPER_SNAKE_CASE`.

## Scheduler architecture

- `DXLinkWebSocketClient` owns a scheduler and exposes it via `getScheduler()`.
- Scheduler can be overridden through `DXLinkWebSocketClient` options; if not provided, `DefaultDXLinkScheduler` is created automatically.
- Services (for example `DXLinkFeed`) use `client.getScheduler()` instead of creating a standalone scheduler.
- Service scheduler keys must be instance-scoped (for example include channel id) to avoid collisions in a shared scheduler instance.

## Packages

- `@dxfeed/dxlink-api` re-exports public API from all dxlink JavaScript protocol packages. The `dxlink-console/*` packages are not re-exported: they are UI libraries built on top of `@dxfeed/dxlink-api`.
- `dxlink-console-effect/*` is the debug console on Effect UI (FEED, DOM, RPC). Its packages are private, linted with `oxlint` rather than ESLint, and follow Effect's guides in `node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/src/90_ui/`; read `dxlink-console-effect/AGENTS.md` before changing them.

## Development Commands

- Run commands from `dxlink-javascript` directory.
- Verify everything (build + test + lint):
  - `npm run build`
  - `npm run test`
  - `npm run lint`
- Format all supported files:
  - `npm run format`
- Lint with auto-fix across packages:
  - `npm run lint:fix`
