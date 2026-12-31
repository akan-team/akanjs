---
"@akanjs/devkit": patch
---

`akan sync` and `akan build` no longer reach for the package registry in a folder nothing is installed in. Bun fetches what a script imports, and runs it, where it finds no `node_modules`, so the processes that read an app's texts, signals and server settings asked npm for whatever those files import. With a slow registry a sync stood still for ten seconds. They now answer at once that the package is missing.
