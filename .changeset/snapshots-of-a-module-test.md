---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A module's test may use `toMatchSnapshot()`. Bun writes the snapshots to `lib/<model>/__snapshots__`, and from then on
`akan sync`, `akan test` and every other command refused the app with "unsupported module folder" until the folder was
deleted.
