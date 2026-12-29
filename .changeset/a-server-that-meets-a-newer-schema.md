---
"akanjs": patch
---

On macOS, a server on SQLite goes on finding every row when a newer release beside it adds an index with a condition on one value (`where: { status: "failed" }`) to the same file. Once such a server had asked for that value, it found no row for any other one, in lists, in counts and for updates, until it was started again. The SQLite that macOS brings does this; the one Bun 1.5 brings on Linux does not.
