---
"akanjs": minor
---

`akanjs/server` no longer exports the devtools serializers (`SignalSerializer`, `ConstantSerializer`, `DepsSerializer`, `DevtoolsRouter`, `DevtoolsJson`) or their payload types (`SignalData`, `ConstantData`, `DepsData`, `DevtoolsIndex` and the rest). They were never used outside the framework; the `/_akan/devtools*` JSON endpoints they serve are unchanged, so a devtools UI should read those payloads over HTTP instead of importing the types.

`akanjs/server` no longer exports `BuilderRpc` or `BuilderRpcEventHandlers`; the dev builder channel now lives with the rest of the dev-only HMR code, which production code never loads. Build tooling that needs the build/runtime contract types (`BuilderMessage`, `BaseBuildArtifact`, `ClientManifest`, `RoutesManifest`, `ChangeBatch` and the rest) can import them, types only, from the new `akanjs/server/buildContract` subpath.
