---
"create-akan-workspace": major
---

`create-akan-workspace` needs Bun 1.5 or later and refuses to start on an older one, saying to run `bun upgrade`. A workspace it creates lints with `bun lint` (`oxlint.config.ts`) and formats with `bun fmt` (the `[fmt]` table in `bunfig.toml`), has no Biome, and runs its commit hook: the hook is executable and `core.hooksPath` is set in the new repository.
