# Agent Development Notes

This is an Effect UI app on `effect/ui`, which ships inside the `effect` package. Before writing
any code in this project, read Effect's own guide, `node_modules/effect/AGENTS.md` (resolve it
from inside a package, e.g. `core/node_modules/effect/AGENTS.md`), then its Effect UI guides,
`node_modules/effect/ai-docs/src/90_ui/*/LLMS.md` — the basics guide first, then the one for the
task at hand — and the worked examples next to them. They cover the architecture, the APIs and
the conventions the project is built on. The installed source of `effect` (`src/ui/**` for
`effect/ui`, `effect/ui/html` and `effect/ui/kit`) is the ground truth for every signature.

## Project Notes

This directory is the dxLink debug console on Effect UI: four packages — `core`, `market-data`,
`rpc` and `app` — each with its own lint, test and TypeScript configuration.
[`ARCHITECTURE.md`](./ARCHITECTURE.md) has the design, [`README.md`](./README.md) how to run it.

- Formatting is the repository's Prettier (`pnpm run format` from `dxlink-javascript`), not
  Oxfmt.
- The packages are consumed as source. Tailwind class names must be literal strings in a file
  under a package's `src`, which `app/src/styles.css` names as a source.
- A Model, props, message or event holds plain JSON-like data only: no `undefined` property
  values, no `NaN`, no class instances. A dxLink object belongs in its card's `ChannelHandleSlot`;
  what it reports is mapped to plain data in the Command or Stream that observes it.
- Reusable functions that return an Effect are `Effect.fn('name')`, or `Effect.fnUntraced` on
  hot paths such as a channel's event batching; never a plain function wrapping `Effect.gen`.
- Errors are `Schema.TaggedError`s. Untrusted input — configuration, query strings, JSON — is
  decoded with Schema, never `JSON.parse` or hand-written type checks; use `Predicate` helpers
  for runtime guards. Logging is `Effect.log*`, never `console.*`.
- Services are `Context.Service`s named `<package>/<path>/<Name>`, built with `Self.of(...)` and
  keeping their state in `Ref`. A plain `try` or a `MutableRef` is only for code that runs
  inside a synchronous third-party callback, where no Effect is running, and says so.
- A channel whose config cannot be decoded shows the failure on its own card; `init` never
  throws.
- The React console in `../dxlink-console` is a separate product with its own conventions; do
  not share code between the two.
