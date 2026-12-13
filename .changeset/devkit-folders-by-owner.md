---
"@akanjs/devkit": minor
---

The build's route and runtime analysis moved out of `@akanjs/devkit`'s `quality/` folder into `routeAnalysis/` (the `runtime*` analysis files, `dictionaryKeys`, `translatorBindings`, `routeSourceValidator` from `app/`, and a new `RuntimeSource` that owns `isRuntimeSource`, `isConstantFile` and `isClientFile`, which were statics of `RuntimeScopeReport`). `RouteRuntimeReport` moved to `transforms/routeRuntimeReport`, and `StoreBootstrap` from `artifact/` to `transforms/storeBootstrap`. `quality/` now holds lint-style rules and reports only, and the devkit folders import each other without a cycle (type-only imports aside).

Other moves, each import to update when upgrading:

- `@akanjs/devkit/commandDecorators/exitCodeError` is now `@akanjs/devkit/util/exitCodeError`. `CliError` and `camelToKebabCase` moved to `util/` too, and the `commandDecorators` entry still re-exports `CliError` and `ExitCodeError`.
- `parseEnvFile` is no longer exported from `@akanjs/devkit/executors`. Import it from the new `@akanjs/devkit/workspace/devEnv` entry, which also exports `DevEnv`. `WorkspaceExecutor.getBaseDevEnv`, `publicEnvPin`, `localServeDomain`, `defaultCloneToLocalEnv` and `assertDeployableEnv` are now `DevEnv.read`, `DevEnv.publicEnvPin`, `DevEnv.localServeDomain`, `DevEnv.defaultCloneToLocal` and `DevEnv.assertDeployable`.
- `CsrArtifactBuilder.bundleOptions` and `CsrArtifactBuilder.barrelImportsPlugin` are now `CsrBundle.options` and `CsrBundle.barrelImportsPlugin`. The HTML helpers (`injectBeforeHeadEnd`, `blankEmbeddedContent`, `createInlineStyle`, `replaceModuleScriptSrc`, `escapeInlineScript`, `resolveHtmlAssetPath`) are now statics of `HtmlInliner`. The CSR and MCP App view builders both use `HtmlInliner.inlineStyle` and `HtmlInliner.inlineScripts`. All of these are exported from `@akanjs/devkit/frontendBuild`.
- `akanApp/devHostPolicy` is split into `devHostState`, `buildStatusPolicy`, `restartPolicy`, `builderPolicy`, `idleSuspendPolicy` and `sourceFingerprints`. `@akanjs/devkit/akanApp` exports the same names as before, plus `generationValue`.

`akan quality`, the maintainability gate in `akan lint` and `akan verify`, and the doctor's recipe duplicate check now read an app's or lib's files through one `WorkspaceSourceFiles`, which parses each file once per run. It skips what git ignores, reading the root `.gitignore` and the `.gitignore` of every folder below it. Before, the quality scan read only the root `.gitignore`, and the gate and the recipe check read none, so the gate measured generated files on disk (`lib/cnst.ts`, `ui/index.ts`) that its copy at the fork point never held. Package scopes still list their files through git.

`Executor.exec`, `Executor.fork`, `Executor.spawnSync`, `Executor.getLocalFile` and `SysExecutor.getLocalFile` are removed, since nothing called them. Use `Executor.spawn`, which now runs through the new `ProcessRun.spawn` in `executors/processRun.ts`. The `Executor.linter` field is now private. Call `getLinter()` instead.

The `@akanjs/devkit/commandDecorators` entry is renamed `@akanjs/devkit/command`, since the folder holds the command builder and has no decorators. Its exports are unchanged. `@akanjs/devkit/commandDecorators/workspaceVersionCheck` is now `@akanjs/devkit/command/workspaceVersionCheck`.
