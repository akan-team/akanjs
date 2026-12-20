---
"@akanjs/devkit": patch
---

The workspace lint configuration now also exists as a `bun lint` preset, exported as `@akanjs/devkit/lint`: `akan.base` holds the built-in and akan rules with their path scoping, and `akan.typeAware` the rules that need types.
An `oxlint.config.ts` exports `akan.base`, or `akan.compose(akan.base, akan.typeAware, { rules })` to add the typed rules and its own.
`akan lint` and `akan verify` still run Biome, so this release changes nothing for a workspace.
