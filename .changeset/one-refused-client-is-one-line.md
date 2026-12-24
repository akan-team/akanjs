---
"akanjs": patch
---

In `libs/shared`, an OAuth client that keeps calling an endpoint closed to it is warned about once in ten minutes per
grant and endpoint, and the next warning says how many calls came in between. A client polling such an endpoint wrote a
warning per call.
