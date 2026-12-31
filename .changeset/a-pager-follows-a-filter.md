---
"akanjs": patch
---

`Load.Pagination` follows a filter chosen while the rows of the page are read again. A page that opens with rows older than its `staleTime` reads them again at once, and a filter chosen in that moment changed the list but not the page numbers below it: they stayed on the page and the count the route had answered until the page was left.
