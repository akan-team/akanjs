---
"akanjs": minor
---

`purge<Filter>(...args, { limit })` and `purgeMany(query, { limit })` take an optional `limit` that caps how many matching rows one call deletes, so a retention sweep can delete a slice per run. The count returned is the number actually deleted.
