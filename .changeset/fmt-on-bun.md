---
"@akanjs/cli": major
"@akanjs/devkit": major
"@akanjs/code": major
"@akanjs/vscode": minor
"akanjs": minor
---

Formatting runs on `bun fmt`, and Biome leaves the workspace: no `biome.json`, no `@biomejs/biome`. The `[fmt]` table in the root `bunfig.toml` holds the settings (120 columns, Bun's import order, Tailwind class order), and `akan lint`, `akan verify`, the commit hook and the editor all format through it. `akan lint` and `akan verify` refuse a workspace that still has a `biome.json` or has no `[fmt]` table, naming the command below.

- **Upgrade, for lint and formatting together.** Bun 1.5 or later. Run `akan update`, then `akan repair lint` once. It writes `oxlint.config.ts` and the `[fmt]` table, deletes `biome.json` after carrying the formatter settings that differ (line width, indentation, quotes, semicolons, the files left out) into the table, takes `@biomejs/biome` out of `package.json`, rewrites `.husky/pre-commit` to `bun fmt --no-script --staged` and `bun lint`, points `.vscode/settings.json` and `.devcontainer/devcontainer.json` at the Akan.js extension, rewrites each `biome-ignore` comment, and lists in the table each file a whole-file `biome-ignore-all format` comment kept as written. Running it again changes nothing. Commit what it changed, then:
  1. `bun install`, which takes Biome out of `node_modules`.
  2. `bun fmt --no-script`, committed on its own. The repair formats nothing by itself and prints how many files differ; `akan repair lint --reformat` formats in the same run, which leaves the repair's changes and the formatting in one working tree. Imports move into Bun's order and classes into Tailwind's, and nothing changes at run time. The layout stays as it was, except where a Biome setting has no counterpart (an override's own line width) and in a file over Biome's 1 MiB limit, which Biome skipped and `bun fmt` formats.
  3. `akan lint-all`, which shows what is left across the workspace, and `akan agent install`, since the agent guide of the older release still names Biome.
- **Check by hand** what `akan repair lint` lists besides the lint items: a Biome setting `bun fmt` has no counterpart for (an override's own formatter settings, a JSON or CSS formatter option, an include pattern that widened what Biome formatted), a `biome-ignore-start format` range, a `[fmt]` table that was already in `bunfig.toml`, which is left as it is, a `package.json` script or a workflow under `.github/workflows` that still runs Biome, and a commit hook or editor file it could not read. A CI step that ran `biome ci` or `biome format` runs `bun fmt --no-script --check`. `akan doctor` names the repair while a `biome.json`, the dependency or a Biome hook is left.
- **`// prettier-ignore`** replaces `// biome-ignore format: <reason>` and the class-order suppression: the statement or JSX element under it stays as written. The comment holds those words alone, so the repair puts the reason on the line above.
- **Import order is Bun's:** built-ins, packages, then relative paths, compared without case, and the names inside one import's braces in the same order. `export * from` lines keep their order.
- **Class order** comes from one stylesheet, `@akanjs/devkit/lint/classOrder.css` (Tailwind and `akanjs/ui`), so a class an app defines itself sorts first. Without `node_modules` classes stay as written, and `bun fmt --no-script --check` passes on them: run `bun install` before formatting or checking.
- **Only TypeScript and JSON are formatted,** as before. The table's first `ignorePatterns` entry lists the extensions left as written: take one out to format it. The env files that hold secrets are named there too, and never formatted.
- **The commit hook** no longer stages a whole file it formatted: a file with unstaged changes as well is checked, and the commit stops if its staged part is not formatted.
- **The editor.** The Akan.js VS Code extension (`akanjs.akan`) is the formatter for TypeScript and JSON, through `bun fmt`, and shows what the untyped `bun lint` pass finds in a file when it is opened or saved. It needs Bun 1.5 or later (`akan.bunPath` names one that is not first on `PATH`), does neither in an untrusted workspace, and never reads an env file. `akan.format.enabled` and `akan.lint.enabled` turn each off. The Biome extension is not used.
- **`@akanjs/devkit`:** `biome.base.json` and its export are gone. `templates/workspaceRoot` has no `biome.json`.
- **`@akanjs/code`:** after an edit the agent's file is formatted with `bun fmt`.
- **`akanjs`:** the declaration of `InternalInfo.exec` now prints its conditional constraint in parentheses, as the formatter writes it. The type is the same, and nothing changes for a caller.
