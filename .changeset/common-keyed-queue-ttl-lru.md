---
"akanjs": minor
---

`akanjs/common` exports `KeyedQueue`, which runs async work one at a time per string key while different keys run together and an idle key is forgotten. It also exports `TtlLru`, a bounded in-memory cache whose entries expire at an epoch time and whose least recently used entries are evicted past its maximum.
