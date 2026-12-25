---
"akanjs": patch
---

An endpoint with `{ cache }` keeps an answer each for two calls whose arguments differ only in what a Map holds, or in
bytes. Every other call keeps the key it had.

API-compatible: `EndpointCacheKeys.textOf(args)` is new.
