---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan sync`, and with it every build and `akan verify`, refused an app that had a `background.ts`: "unsupported app root file". It is one of the app's root files now. `akan typecheck` and `akan verify` check its types, which no other file imports, and an import of server code in it is reported as in any other file of the client.
