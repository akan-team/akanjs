---
"akanjs": minor
---

`akanjs/server` no longer exports the devtools serializers (`SignalSerializer`, `ConstantSerializer`, `DepsSerializer`, `DevtoolsRouter`, `DevtoolsJson`) or their payload types (`SignalData`, `ConstantData`, `DepsData`, `DevtoolsIndex` and the rest). They were never used outside the framework; the `/_akan/devtools*` JSON endpoints they serve are unchanged, so a devtools UI should read those payloads over HTTP instead of importing the types.
