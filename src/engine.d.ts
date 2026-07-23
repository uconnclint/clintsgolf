// engine.d.ts — loose ambient types for the vendored plain-JS engine/ (JSDoc, no .d.ts of
// its own by design — see clint-engine/docs/CONTRACTS.md package rule #1: "plain browser ES
// modules, no bundler, no TypeScript"). Without this, `tsc` fails on any relative import into
// engine/ with TS7016 ("implicitly has an any type") — allowJs is deliberately OFF (see
// tsconfig.json), and a plain `declare module "../engine/core/context.js" { ... }` does NOT
// suppress that (verified empirically): TS resolves a relative, extension-explicit specifier
// against the real filesystem first, finds the real .js file, and never falls through to an
// ambient lookup for the non-wildcard form. Only the WILDCARD form below (one `*` covering
// everything under engine/) is honored for a path that resolves to a real file — confirmed by
// deliberately misusing ctx.settings in main.ts and seeing tsc stay silent either way, so
// don't bother re-adding a nested exact-path block; it has no effect once this wildcard
// exists. Net effect: every import from engine/ types as `any` — genuinely loose, matching
// what the task asked for; CONTRACTS.md remains the real source of truth for these shapes.
declare module "../engine/*";
