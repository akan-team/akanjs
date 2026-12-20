---
"@akanjs/cli": major
"@akanjs/devkit": major
"@akanjs/code": major
---

Lint runs on `bun lint`, with the rules `oxlint.config.ts` names. `akan lint` and `akan verify` refuse a workspace that has no `oxlint.config.ts`, naming `akan repair lint`.

- **Upgrade.** One run of `akan repair lint` moves lint and formatting together: the steps are in the `bun fmt` entry of this release. For lint it writes `oxlint.config.ts` (`akan.compose(akan.base, akan.typeAware)` from `@akanjs/devkit/lint`) and rewrites each `biome-ignore lint/…` comment.
- **Suppressions name their rule.** `// biome-ignore lint/plugin: <reason>` becomes `// eslint-disable-next-line akan/<rule> -- <reason>`, and a file-level one `/* eslint-disable akan/<rule> -- <reason> */`. The comment covers the one line below it, and an akan rule written without `akan/` suppresses nothing.
- **Check by hand** what `akan repair lint` lists: a rule level the workspace had set in `biome.json`, which goes into `oxlint.config.ts` as a third layer under the name the report gives, a level an override held in that layer's `overrides` for the same files; a `biome-ignore` comment with no finding under it, which is deleted or moved to the line the diagnostic names; a `biome-ignore-start` range, which becomes `/* eslint-disable <rule> -- <reason> */` and `/* eslint-enable <rule> */`; and a commit hook or `biome.json` the command could not read. A CI step that ran `biome ci` runs `bun lint --no-script --type-aware` instead.
- **An unused import is reported, not removed.** `akan lint` and `akan verify` write only what the formatter changes; `eslint/no-unused-vars` is an error to delete by hand.
- **Rules that read types** (`typescript/no-misused-promises`, `typescript/no-floating-promises`, …) run in `akan verify`, not in `akan lint` or the commit hook.
- **Three rules were split,** so each has one level: `no-construct-raw-error` (a warning) from `no-throw-raw-error`, `no-attribute-color` (a warning) from `no-inline-color`, and `no-daisyui-color-slot` (an error) from `no-daisyui-legacy-class`, which keeps the component classes as a warning.
- **`@akanjs/devkit`:** the `.grit` plugin files are gone from `@akanjs/devkit/lint`. A `RepairReport` may carry `changedFiles`.
- **`@akanjs/code`:** after an edit the errors `bun lint` reports in the agent's file are appended to the tool result.
