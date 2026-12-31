---
"akanjs": patch
---

The page cache answers a visitor's second page too. Every page Akan.js opens in a browser writes two small cookies of its own, `path` and `siteurl`, and the cache took them for a sign that the server may know the visitor. So only the first page of a visit came from the cache: each full page load after it was drawn anew, with `X-Akan-Cache: BYPASS`, however long the page was to be kept. Those two cookies now count as nothing, as `theme` and `akan-lang` do. A page that reads a cookie is still never stored, and a visitor with a cookie of your own app or of a sign-in is still answered apart.
