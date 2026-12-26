---
"@akanjs/devkit": patch
"create-akan-workspace": patch
---

Every workspace typechecks with Bun's `bun check` unless its root `package.json` sets `"akan": { "typechecker": "tsc" }`.
Before, only a workspace naming `"bun"` there did, and new workspaces were created with that key. `bun check` follows
TypeScript 7, so an existing workspace may see a type error `tsc` let through; fix it, or set `"tsc"` to keep the old
checker. `AKAN_TYPECHECKER` still overrides the key for one run.

API-breaking: fix what `bun check` reports (a tsconfig that still sets `baseUrl` fails with TS5102, whose message says
what to write instead), or set `"akan": { "typechecker": "tsc" }` in the root `package.json`.
