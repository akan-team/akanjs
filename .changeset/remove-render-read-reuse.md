---
"akanjs": patch
---

`fetch.setRenderReuse` and `FetchPolicy.reuseMs`, added during the 3.4.0 release candidates, are removed before the release. They answered a query a render started from the last answer held for a moment, to spare a native app the reads its layouts repeated on every page. A kept layout (`layout().config({ keep: true })`) now draws those layouts once, so nothing repeats to be spared, and an answer held on a timer is one more place a page can show what the server no longer holds.

An app that called `fetch.setRenderReuse(...)` or passed `reuseMs` on a release candidate deletes the call; no stable release had either.
