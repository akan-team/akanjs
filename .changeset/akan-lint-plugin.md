---
"@akanjs/devkit": patch
---

The workspace lint rules now also exist as a `bun lint` plugin, exported as `@akanjs/devkit/lint/plugin`.
`akan lint` and `akan verify` still run Biome, so this release changes nothing for a workspace.
