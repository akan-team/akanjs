---
"@akanjs/devkit": patch
---

The workspace lint configuration now also exists as a `bun lint` preset, exported as `@akanjs/devkit/lint`: `akan.base` holds the built-in and akan rules with their path scoping, and `akan.typeAware` the rules that need types.
`akan lint` and `akan verify` still run Biome, so this release changes nothing for a workspace.
