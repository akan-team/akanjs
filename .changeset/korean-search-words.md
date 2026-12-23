---
"akanjs": patch
"@akanjs/devkit": patch
---

`q.search(text, { prefix: true })` takes every Korean word of the text with the particle written onto it, not the last word alone. `회의 가격표` now finds "회의에서 가격표를 정했다", which it missed on SQLite and Postgres alike. Words of other scripts and a search without `prefix` match as before.
