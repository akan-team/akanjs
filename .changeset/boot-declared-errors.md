---
"akanjs": patch
---

A server with many endpoints and a large dictionary starts sooner. The boot-time warning about an endpoint's declared
`errors` listed every key of every dictionary once per signal; it now looks up only the declared ones.

API-compatible: only names marked `@internal` changed.
