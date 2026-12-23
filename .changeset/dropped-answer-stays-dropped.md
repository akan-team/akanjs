---
"akanjs": patch
"@akanjs/devkit": patch
---

`EndpointCacheControl.invalidate(endpoint, args)` holds on every instance. A call another instance was already answering
with the data from before the write kept its answer: callers that came after the write joined that run, and it was then
stored for the rest of its TTL. Now they get a fresh answer and the old one is not stored, as
`invalidate(endpoint)` without arguments already did.

The dropped call leaves a short marker in the cache for ten minutes. An instance on an earlier release reads past it with
a `Cache read failed` warning in the log.

API-compatible: `EndpointCacheKeys` gains `read`, and its `invalidate` asks less of the cache it is given.
