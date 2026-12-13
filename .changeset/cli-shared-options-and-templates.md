---
"@akanjs/cli": minor
"@akanjs/code": minor
"@akanjs/devkit": minor
"create-akan-workspace": minor
---

`akan code` now judges a turn by the content of the files it changed, so re-editing a file that was already modified before the turn triggers the verify, dev-log and preview checks; before, such an edit counted as no change. The turn takes one git snapshot at its start and one at its end and hands the result to every feedback source. In the `@akanjs/code` API, `AkanEditScope.baseline(cwd)` is now `AkanEditScope.snapshot(cwd)`, `AkanEditScope.since(cwd, before)` takes that snapshot, a `TurnFeedbackSource`'s `observe(edits)` receives the turn's edit scope, `TurnFeedback` takes a `cwd` option, and `DevLogFeedback` and `PreviewFeedback` no longer take `cwd`.

Comment checks share one extractor: `akan verify`'s added-comment warning and the comment-density check now exempt the same directives (`biome-ignore`, `@ts-*`, `eslint-*`, `prettier-ignore`, `#region`/`#endregion`, `/// <reference`, `#__PURE__`/`@__PURE__`, `@__NO_SIDE_EFFECTS__`), also when the directive opens the second line of a block comment.

A new app's and a new library's own service module (`lib/_<name>/`) is now written by the same `service` template as `akan create-service`, with `serverMode: "batch"`. Its dictionary now ends in `.error({})` like every other service dictionary, and the library's service file no longer carries the commented-out `// import type * as srv from "../srv";` line. Everything else in the generated files is unchanged.

`akan --help` now names positionals the way `akan <command> --help` does, for example `[apps...]` and `[test-files...]` instead of `[apps]` and `[testFiles]`. In `@akanjs/devkit/commandDecorators`, the unused `Commands` stub, `TargetOption.type`, and the `cloud`, `dev`, `arg` and `option` members of the `command(...)` builder context are removed: declare every target with `public`. The `internalArgTypes` export is now the table of internal argument types (usage name, description and resolver) instead of an array of their names.

`create-akan-workspace` now passes every option it does not read itself to `akan create-workspace`, as given, so options such as `--agent-install`, `--mcp-install` and `--bun-dependency` work from it too. It reads only `--registry` itself. It no longer sends `--libs=false --init=true --sample=true` when you leave them out; `akan create-workspace` applies the same defaults. Its `--help` now lists only `--registry`; run `akan create-workspace --help` for the rest.

The guidelines `akan guideline show`, `get_guideline` and `akan agent install` serve no longer end in the four-line "Review Checklist" meant for their authors; `cssRule` and `recipeRule` keep only their domain checks.

Every native `--env` option now lists its choices in one order, `local, debug, develop, main`; the accepted values and defaults are unchanged.
