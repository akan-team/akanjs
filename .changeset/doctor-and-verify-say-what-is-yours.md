---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Four messages of a workspace that nobody had to act on are gone or say what they mean:

- `akan doctor` no longer reports copied recipe classes in a library that is as it was installed, nor classes passed to
  another recipe, such as `buttonRecipe({}, "flex …")`.
- `akan doctor` said the freshness of generated files was `unknown` right after `akan sync`. `akan sync` and
  `akan verify` now record their run, as `akan repair generated` did. A sync that failed is recorded too: doctor then
  answers `stale`, with the app or library it failed for and the command to run.
- The warning on an index that is no longer declared names your app in `akan migrate <app> prune-indexes`.
- `typescript/no-floating-promises` no longer asks for `await` before `mock.module()` of `bun:test`.
