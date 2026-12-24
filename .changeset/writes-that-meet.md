---
"akanjs": patch
---

Two writes to one document at the same moment no longer undo each other, on SQLite and Postgres:

- A document saved a second time writes what changed since its first save. It used to write the first save's fields
  again, over anything another request had stored in between, and a field set back to the value it was read with was not
  written at all.
- A `save()` or an update overtaken by a removal is refused with the same `NoDocumentError` as one that starts after the
  removal. It used to write into the removed row and tell live lists the document was still there.
- Of two removals of one document, one removes it and the other gets `NoDocumentError`, so remove hooks and cascades run
  once.
- A save beside another write of a different field answers, and tells its hooks and live lists, the row both left. They
  used to show the other field's old value until the next write.
- A cascade goes on when another request removes one of its targets first. It used to stop there and leave the rest.

API-compatible: `DocumentDatabaseOwner.transactionKey` is optional, so an owner written before it still satisfies the
type.
