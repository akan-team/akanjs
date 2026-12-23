---
"akanjs": patch
---

An endpoint with `{ cache }` keeps an answer each for two calls whose arguments differ only in what a Map holds, or in
bytes. Both used to share one entry, so the second caller was given the first one's answer. A call over HTTP cannot send
such an argument to a query; one over MCP can. Every other call keeps the key it had.

API-compatible: `EndpointCacheKeys.textOf(args)` is new.
