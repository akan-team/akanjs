---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A workspace that names no typechecker is checked by Bun's `bun check` first, in about a second, in `akan verify`,
`akan typecheck` and `akan build`. `bun check` follows TypeScript 7, so it can refuse code that `tsc` lets pass: there
`tsc` decides as before, and what `bun check` alone refuses is a warning that names the file, until 4.1 fails on it. To
choose one checker, set `"akan": { "typechecker": "bun" }` or `"tsc"` in the root `package.json`; new workspaces are
created with `"bun"`.

A tsconfig option that TypeScript 7 removed, such as `baseUrl`, is reported in the tsconfig that sets it, with the
`paths` to write there. It was reported in a generated file, with `paths` that led out of the workspace.
