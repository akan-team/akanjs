---
"akanjs": patch
---

With `option.setMcp({ search })`, `findTools` reads a query for its first 1,000 characters and 32 different words. A
longer query is answered by those.
