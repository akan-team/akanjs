---
"@akanjs/devkit": patch
---

A production build of a large app on Windows no longer fails with `EMFILE: too many open files` while it bundles the SSR routes. Bun on Windows keeps a file open for the whole of an async read, and the bundler runs the build plugins' load hook for every module at once, so an app of a few thousand modules opened more than the 8,189 files a Windows process may hold. The plugins now read each module's source synchronously.
