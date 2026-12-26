---
"akanjs": patch
---

In `libs/shared` on PostgreSQL, two servers that change the status of one member at the same moment no longer lose one
of the two changes. A member an administrator restricted again could come back active when the earlier restriction ran
out in that instant, and two administrators who restricted or released together were counted twice in the summary.
`wakeUser`, `dormantUser`, `restrictUser`, `releaseUser` and the sweep of ended restrictions take the member's row
first, through the generated `changeUser`. SQLite has one writer at a time and was not affected. An app that keeps its
own copy of the library gets this with `akan update-library shared`.
