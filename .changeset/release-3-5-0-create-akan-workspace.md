---
"create-akan-workspace": minor
---

`create-akan-workspace` passes every option it does not read itself to `akan create-workspace`, as given, so `--agent-install`, `--mcp-install` and `--bun-dependency` work from it too. It reads only `--registry` itself, no longer sends `--libs=false --init=true --sample=true` when they are left out, and its `--help` lists only `--registry`: run `akan create-workspace --help` for the rest.
