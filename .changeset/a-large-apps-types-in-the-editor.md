---
"akanjs": patch
---

Completion in the editor is faster in an app with many modules. The type of `fetch` was made of some seventeen parts for each database module, and TypeScript looks for each of its names in all of them, so the cost grew with the square of the app. Each module is now one part. In an app of 170 database modules a completion in a store takes 3.9 s where it took 5.6 s, and one in a page 3.7 s where it took 5.4 s. A small app is as it was. The names and types of `fetch`, `sig` and `st` are the same.

API-compatible: `fetch` holds the same names with the same types; only how the type is put together changed.
