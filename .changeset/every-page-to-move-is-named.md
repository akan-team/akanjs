---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan sync`, `akan verify` and a build name every route file whose default export is no `page()`, `layout()` or `rootLayout()`
chain, or whose exports break the route convention, in one run. They stopped at the first. Each line gives the path from the
workspace's root and the command that prints the recipe: `akan guideline show workspaceRecipes`.

`akan verify` says `typecheck skipped` after a sync that failed. The step was missing from the line.
