---
"@akanjs/devkit": patch
---

A production build on Windows no longer starts thousands of file reads at once in the icon import census, the route bootstrap entries or the shared file helper, the reads that still took a large app close to the 8,189 files a Windows process may hold open. The file helper and the module source reader still drop a leading byte order mark, as `Bun.file().text()` did.
