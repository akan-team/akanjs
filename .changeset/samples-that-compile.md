---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

What a new app and its coding agent copy from now compiles.

- The commented examples in the sample app can be uncommented: `pubsub` and `message` are told apart, `Model.Edit` and
  `Model.New` name their slice, and the notification history takes the caller's id from `.with(CurrentUserId)`.
- `isValidEmail` in the sample's `common/validators.ts` refused every address with an "s" in it. An app that kept the
  function calls `isEmail` of `akanjs/common` in its place.
- `akan verify` has no warning for a fresh sample. An empty task list is drawn by the page and handed to the Zone as
  `empty`, so its markup no longer goes to the browser as code.
- The recipes an agent reads (`akan guideline show workspaceRecipes`) had eight snippets that failed a typecheck.
  `akan agent install` brings the corrected ones into a workspace.
