---
"@akanjs/devkit": patch
"@akanjs/cli": patch
"create-akan-workspace": patch
---

A new workspace typechecks with Bun's `bun check`, which takes about a second where `tsc` took tens on a cold run. The
root `package.json` names it (`"akan": { "typechecker": "bun" }`). A workspace without that key keeps `tsc` and can add
it at any time, and `AKAN_TYPECHECKER` overrides the key for one run.
