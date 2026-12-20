---
"@akanjs/cli": major
"@akanjs/devkit": major
"@akanjs/code": major
---

Lint runs on `bun lint`. Biome stays as the formatter only: layout, import order and Tailwind class order. `akan lint` and `akan verify` run both, and refuse a workspace that has no `oxlint.config.ts`, naming the command below.

- **Upgrade.** Run `akan update`, then `akan repair lint` once. It writes `oxlint.config.ts` (`akan.compose(akan.base, akan.typeAware)` from `@akanjs/devkit/lint`), takes the `linter` and `plugins` sections out of the workspace `biome.json`, adds the lint line to `.husky/pre-commit`, and rewrites each `biome-ignore` comment. Running it again changes nothing. Then run `akan lint-all`, which shows what is left across the workspace (`akan verify` reads only the files git reports as changed), and `akan agent install`, since the agent guide of the older release still tells an agent to write `biome-ignore`. `akan doctor` names the repair while `oxlint.config.ts` is missing.
- **Suppressions name their rule.** `// biome-ignore lint/plugin: <reason>` becomes `// eslint-disable-next-line akan/<rule> -- <reason>`, and a file-level one `/* eslint-disable akan/<rule> -- <reason> */`. The comment covers the one line below it, and an akan rule written without `akan/` suppresses nothing. `biome-ignore format:` comments stay as they are.
- **Check by hand** what `akan repair lint` lists: a rule level the workspace had set in `biome.json`, which goes into `oxlint.config.ts` as a third layer under the name the report gives, a level an override held in that layer's `overrides` for the same files; a `biome-ignore` comment with no finding under it, which is deleted or moved to the line the diagnostic names; a `biome-ignore-start` range, which becomes `/* eslint-disable <rule> -- <reason> */` and `/* eslint-enable <rule> */`; and a commit hook or `biome.json` the command could not read. A CI step that ran `biome ci` to lint needs `bun lint --no-script --type-aware` beside it.
- **An unused import is reported, not removed.** `akan lint` and `akan verify` write only what Biome formats; `eslint/no-unused-vars` is an error to delete by hand.
- **Rules that read types** (`typescript/no-misused-promises`, `typescript/no-floating-promises`, …) run in `akan verify`, not in `akan lint` or the commit hook.
- **Three rules were split,** so each has one level: `no-construct-raw-error` (a warning) from `no-throw-raw-error`, `no-attribute-color` (a warning) from `no-inline-color`, and `no-daisyui-color-slot` (an error) from `no-daisyui-legacy-class`, which keeps the component classes as a warning.
- **`@akanjs/devkit`:** `biome.base.json` holds no lint rule, and the `.grit` plugin files are gone from `@akanjs/devkit/lint`; a `biome.json` that lists one in `plugins` no longer loads. A `RepairReport` may carry `changedFiles`.
- **`@akanjs/code`:** after an edit the agent's file is formatted with Biome, and the errors `bun lint` reports in it are appended to the tool result.
