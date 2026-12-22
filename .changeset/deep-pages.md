---
"akanjs": patch
---

On SQLite, a page far down a list no longer reads every row above it. With a sort by `createdAt` or `updatedAt` alone,
and an index serving the condition, page 500 of 100,000 rows costs about a tenth of what it did. It covers numbered
pages and `loadMoreOf` alike, and returns the same rows.

API-compatible: `DocumentDatabaseOwner.readsIndexOnly` is optional, so an owner written before it still satisfies the
type.
