---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

The box "Build failed: backend" goes away once the backend of `akan start` runs again. After a backend had ended more
often than files had been saved, the save that mended it brought the server back, and the box stayed on every page, also
after a reload. A box that belongs to something else, such as a page that does not build, stays until that is mended.

A save of `akan.config.ts` is applied while the backend does not start. It could be put on hold for the next save,
though it was often the one that mended the backend.
