---
"akanjs": patch
---

A `pull` update on SQLite stores an array under Bun 1.4.5 (SQLite 3.54) again. It stored the array as JSON text there, so the field read back as a string. On every Bun version, the elements that stay now keep their value: a boolean was rewritten as `1` or `0`, and a `null` was dropped. `pull(null)` now removes only the nulls, where it emptied the array. A field an earlier `pull` already stored as text becomes an array again at the next `pull` or `push` on it.
