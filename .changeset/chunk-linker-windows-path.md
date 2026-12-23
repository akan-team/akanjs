---
"@akanjs/devkit": patch
---

`akan build` on Windows no longer fails in "Building SSR route artifacts" with `[ClientChunkLinker] … imports …, which was left out`. A joined client chunk importing a chunk outside it now finds that chunk when its path has backslashes.
