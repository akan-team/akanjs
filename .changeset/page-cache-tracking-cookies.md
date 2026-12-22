---
"akanjs": patch
---

The page cache answers visitors it used to render for every time.

- A visitor whose only cookies are the theme, `akan-lang`, `akan-breakpoint` or a known analytics id (`_ga`, `_ga_*`,
  `_gid`, `_fbp` and the like) counts as anonymous. Before, one Google Analytics cookie switched the cache off for that
  visitor. A page that reads a cookie or a header is still never stored, and any other cookie still skips the cache.
  `AKAN_ROUTE_CACHE_TRACKING_COOKIES` changes the list, and `off` restores what 4.0.0 did.
- `AKAN_ROUTE_CACHE_SIGNED_IN=1` lets signed-in visitors read the pages stored for anonymous ones. A render they cause
  is never stored.
- The caches hold 1,000 entries instead of 100, and by default no more than 64 MB of HTML and 32 MB each of RSC payloads
  and RSC patches. An app with more than 100 pages used to evict a page before its next visitor.
- A stored page keeps its compressed forms and drops the raw HTML, and pages are compressed for storing one at a time.
  Storing 32 pages at once used to take about 110 MB for the compressors alone.
