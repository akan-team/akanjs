---
"@akanjs/devkit": minor
"@akanjs/cli": patch
"akanjs": minor
---

The dev CSR page (`/__csr`, `?csr=true`, a mobile WebView session) is always the module registry. `AKAN_DEV_CSR`
and `AKAN_DEV_CSR_REBUILD` are no longer read: `AKAN_DEV_CSR=artifact` and its per-save single-file rebuild are
gone, and the first CSR request arms the registry as before, a replaced builder included. Remove both variables
from a shell or a script that sets them. `AKAN_DEV_CSR_PATCHER` is no longer a documented knob; the dev server
still turns the patcher off by itself after a builder dies mid-patch. `akanjs/server/hmr/csrDevManifest` no longer
exports `resolveDevCsrMode` and `DevCsrMode`, and a `csr-updated` message's `mode` is always `"registry"`.

A save restarts the dev backend when the backend imports the saved file (its import graph from `main.ts` and
`server.ts`), the rule an idle wake already used, instead of by the file's path. A save to a file only the browser
loads (`lib/st.ts`, `lib/__client/*`, a constant no server file imports) no longer restarts it. The graph also
walks the `workers` entries of akan.config.ts, which the backend starts by path. The path rule still decides while
no graph was scanned. `DevChangePlan` gains `metadataFiles` and `restartsBackend`, and its `reasonByFile` no
longer carries `"runtime-metadata"`.

Loading `akan.config.ts` no longer writes `AKAN_PUBLIC_*` into `process.env`. A command computes the public env
once (`AppPublicEnv.resolve`: akan.config.ts over the image's env, the command's, `--public-env` and the shell
with `.env`) and `AppExecutor.publishCommandEnv` writes it for the processes it starts; `akan test`, `akan
script` and the typecheck pass the config's locale and route prefix keys to their child themselves. A script
that read `process.env.AKAN_PUBLIC_LOCALES` right after `app.getConfig()` reads `AppPublicEnv.ofConfig(config)`
instead.

Dev saves write stylesheets through the same `StyleAssets.write` as a build, so a dev stylesheet is run through
the optimizer unminified (its hashed file name changes) and an `@import` the optimizer drops is warned about in
dev too. A generated file that imports the signal macro in a shape the server build cannot rewrite now fails the
build with the file's name instead of being bundled unchanged.

`"use client"` is recognised anywhere in a file's directive prologue (after `"use strict"` too) and no longer
when its quotes differ or the string is part of an expression; a macro import is recognised with `assert { type:
"macro" }` as well as `with`. Module resolution in the build tries `.ts` before `.tsx` everywhere, resolves a
dotted file name such as `./Memo.Zone`, and takes only the longest matching tsconfig `paths` wildcard, as
TypeScript does. Route seed candidates are tried in `compareRouteSpecificity` order for both exact and prefix
matches, so a static segment wins over a parameter whatever order the index was written in.

`@akanjs/devkit` API changes, for code that builds on it:

- `hasUseClientDirective` is `isUseClient`; `isUseClient`, `hasMacroImport` and `isNodeModule` come from
  `@akanjs/devkit/transforms`.
- `prepareCssAsset` is `StyleAssets.prepare`.
- The builders (`SsrBaseArtifactBuilder`, `PagesBundleBuilder`, `AllRoutesBuilder`, `CsrArtifactBuilder`,
  `McpAppViewBuilder`, `FontOptimizer`) take a `BuildTarget` (`BuildTarget.production(app)`,
  `BuildTarget.dev(app)`) where they took `"build" | "start"`; `bundleConditions` and `FontOptimizerCommand` are
  removed, and `bundleDefine` takes the public env, a `production` flag and the render env.
- The devkit's `BuildRouteClientResult` is `RouteClientBuildResult`, which extends the one `akanjs/server` reads.
- `PagesBundleBuilder.transformServer*` and `createServerUseClientFetchPlugin` moved to `ServerFetchRewrites` in
  `@akanjs/devkit/transforms`.
- `AppExecutor.getPublicEnv()` takes no patterns and returns the frozen value; `NativePublicEnv.pin` records the
  pin without touching `process.env`, and `NativePublicEnv.derivedKeys` is `AppPublicEnv.derivedKeys`.
- `SOURCE_EXTS`, `shouldRestartBackendByDevPlan` and `runtimeMetadataFilesOf` are removed from the dev host
  policy: use `DevChangePlanner.isSourceFile`, `BackendImportGraph.touchedBy` and `devPlan.metadataFiles`.
