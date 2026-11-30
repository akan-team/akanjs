---
"@akanjs/devkit": patch
"@akanjs/cli": patch
"create-akan-workspace": patch
---

fix(devkit): a package build writes only its dist manifest, and a test fixture's import is no dependency

`akan build-package` wrote the scanned dependency set into the package's source `package.json`, so a release build left
committed manifests changed. It now writes the dependencies into the dist manifest only; a custom `build.ts` that drops
the dependency fields from its manifest keeps them dropped. The dependency scanner also skips `*.fixture.*` files, so
`@akanjs/devkit` no longer publishes `react-server-dom-webpack`, which only a test fixture imports.
