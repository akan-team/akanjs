---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

What a new app and its coding agent copy from now compiles.

- `isValidEmail` in the `common/validators.ts` of the 4.0.0 sample refused every address with an "s" in it. The new
  sample has no such file; an app that kept the function calls `isEmail` of `akanjs/common` in its place.
- `akan verify` has no warning for a fresh sample.
- The recipes an agent reads (`akan guideline show workspaceRecipes`) had eight snippets that failed a typecheck.
  `akan agent install` brings the corrected ones into a workspace.
