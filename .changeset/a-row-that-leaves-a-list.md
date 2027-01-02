---
"akanjs": patch
---

When a write takes a row out of a live list (`.live()` on a slice), the list is told the id alone. It was sent the whole light row as it had just been saved, which it had no use for: a list drops a row by its id.

A write that only takes rows out of lists makes no light row for them any more, so it reads nothing for it either.
