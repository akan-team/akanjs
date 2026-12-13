---
"@akanjs/devkit": minor
"akanjs": minor
---

Removed parts of the `@akanjs/devkit` surface that nothing in the repository called. Each one below had no in-repo caller and is removed:

- `Executor`: `setTsConfig`, `typeCheck`, `typeCheckAsync`, `getTypeChecker`, the `typeChecker` field, and `lint`.
- `SysExecutor`: `getViewComponents`, `getUnitComponents`, `getTemplateComponents`, `getViewsSourceCode`, `getUnitsSourceCode`, `getTemplatesSourceCode`, `getScalarConstantFiles`, `getScalarDictionaryFiles`, `getConstantFiles`, `getConstantFilesWithLibs` and `getDictionaryFiles`.
- `WorkspaceExecutor`: `getScalarConstantFiles`, `getConstantFiles`, `getDictionaryFiles` and `getViewFiles`.
- `AppExecutor`: `increaseBuildNum` and `decreaseBuildNum`. The `increaseBuildNum` and `decreaseBuildNum` functions are also gone from `@akanjs/devkit/akanConfig`.
- `TypeChecker`: the constructor and the per-file methods `check`, `formatDiagnostics`, `getDetailedDiagnostics` and `hasNoTypeErrors`, with the `configPath`, `configFile` and `config` fields. Use `TypeChecker.checkProject` instead. The typecheck worker no longer accepts `AKAN_TYPECHECK_FILE`.
- `Linter`: `lint`, `lintFile`, `fixFile`, `formatLintResults`, `getDetailedLintInfo`, `hasNoLintErrors`, `getErrors`, `getWarnings`, `getConfigForFile` and `getProblematicRules`. What is left is `Linter.biomeCommand`, Biome config discovery, `fixFiles`, `batchArgs`, and a new `Linter.check({ root, targets, configPath, write })`. `Linter.check` runs `biome check` with a JSON report, and `akan lint` and `akan verify` both use it now.
- The `BuildClientOptions` and `BuildClientResult` types in `frontendBuild`.
- `isLegacyBackendFallbackFile`, `shouldRestartBuilderByDevPlan` and `BackendImportGraph.lastRefreshSucceeded` in `akanApp`.

In `akanjs/server`, the `"restart-builder"` and `"sync-generated"` members of `DevChangeAction` are removed. No builder produced the first, and nothing read the second. The dev builder's `invalidate` event now always carries `devPlan`. The new `akanjs/server/artifact/devBuildRecovery` subpath exports `DevBuildRecovery`, so the dev host uses the backend's own recovery rule instead of a copy of it.

`GitRevision` gains `run(args, env)`, which runs git with `GIT_OPTIONAL_LOCKS=0`, and a `strict` option on `forkPointOf`. The maintainability baseline check and the API report policy now read git through `GitRevision`. The API report policy therefore no longer refreshes the index under a concurrent git command.
