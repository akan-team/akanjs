---
"akanjs": patch
---

The script policy's report endpoint, `/_akan/csp-report`, takes at most 30 posts from one address a minute, an IPv6 address counted by its /64. Past that it answers 429 with `Retry-After` and does not read the body.
