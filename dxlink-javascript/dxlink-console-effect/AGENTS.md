# Agent Development Notes

This is an Effect UI app. Before writing any code in this project, read Effect UI's own guide,
`node_modules/@effect/ui/AGENTS.md` (resolve it from inside a package, e.g.
`core/node_modules/@effect/ui/AGENTS.md`), and the worked examples it names under
`node_modules/@effect/ui/ai-docs/src/10_ui/`. It covers the architecture, the APIs and the
conventions the project is built on. The installed source of `@effect/ui` and `@effect/ui-kit`
is the ground truth for every signature.

## Project Notes

This directory is the dxLink debug console on Effect UI: four packages — `core`, `market-data`,
`rpc` and `app` — each with its own lint, test and TypeScript configuration.
[`ARCHITECTURE.md`](./ARCHITECTURE.md) has the design, [`README.md`](./README.md) how to run it.

- Formatting is the repository's Prettier (`pnpm run format` from `dxlink-javascript`), not
  Oxfmt.
- The packages are consumed as source. Tailwind class names must be literal strings in a file
  under a package's `src`, which `app/src/styles.css` names as a source.
- A Model, props, message or event holds plain JSON-like data only: no `undefined` property
  values, no `NaN`, no class instances. A dxLink object belongs in a `ChannelHandles` service;
  what it reports is mapped to plain data in the Command or Stream that observes it.
- The React console in `../dxlink-console` is a separate product with its own conventions; do
  not share code between the two.
