---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Fixes found upgrading a large workspace from 3.5 to 4.0.

- **`bun fmt` formats TypeScript and JSON only.** The `[fmt]` table lists what to format (`"*"`, `"!*/"`, `"!*.{ts,tsx,json,jsonc}"`) instead of each extension to skip, so a `.inc`, an extensionless `README` or a `.webmanifest` is left as written. `akan repair lint` rewrites the old list in a table it wrote and keeps what you added.
- **A new lib's `tsconfig.json` no longer references a `tsconfig.spec.json` nothing creates.** `akan doctor` warns about an existing tsconfig whose `references` name a missing file, and a lint finding prints its `help` line.
- **`akan update` raises a declared `@types/bun` below 1.5.** `akan doctor` and `akan repair lint` name it.
- **`akan repair lint` rewrites `biome-ignore` comments in every folder the formatter covers**, lists a workspace that had the typed linter domains off, and keeps `@biomejs/biome` while source still uses it, naming the files.
- **`typescript/await-thenable` is off in `akan.typeAware`.** It flagged `await st.do.<action>()` on a synchronous action and `await router.push()`.
