---
"akanjs": patch
---

A page that reads a cookie or a header of its visitor is never kept in the page cache, also where a client component reads it after the shell is out, behind `use()` or a `Suspense`. The cache decided as the server's part ended, so such a page could be stored with what it had read and answered to the next visitor until its `pageCache` ran out.
