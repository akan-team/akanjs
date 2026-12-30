---
"akanjs": patch
---

A list that a page brings along knows that more rows follow when it was asked for with `limit: 0`, or with more than the 500 rows one answer holds. Its `hasMoreOf<Model>` was `false` until the store read the list itself, so an infinite scroll stopped at 500 rows and `loadMoreOf<Model>` did nothing.
