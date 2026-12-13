---
"@akanjs/code": minor
"@akanjs/devkit": patch
---

`akan code` now judges a turn by the content of the files it changed, so re-editing a file that was already modified before the turn triggers the verify, dev-log and preview checks; before, such an edit counted as no change. The turn takes one git snapshot at its start and one at its end and hands the result to every feedback source. In the `@akanjs/code` API, `AkanEditScope.baseline(cwd)` is now `AkanEditScope.snapshot(cwd)`, `AkanEditScope.since(cwd, before)` takes that snapshot, a `TurnFeedbackSource`'s `observe(edits)` receives the turn's edit scope, `TurnFeedback` takes a `cwd` option, and `DevLogFeedback` and `PreviewFeedback` no longer take `cwd`.

Comment checks share one extractor: `akan verify`'s added-comment warning and the comment-density check now exempt the same directives (`biome-ignore`, `@ts-*`, `eslint-*`, `prettier-ignore`, `#region`/`#endregion`, `/// <reference`, `#__PURE__`/`@__PURE__`, `@__NO_SIDE_EFFECTS__`), also when the directive opens the second line of a block comment.
