---
"akanjs": patch
---

A page with many links is live sooner. `Link` asked twice per link whether its `href` leaves the site, and answered by
parsing it as an absolute URL, which throws on a plain path. On a slow phone that was a tenth of a second for a list of
200 rows, before the first of them could be pressed. A path or a fragment is now told by how it starts.
