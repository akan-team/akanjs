---
"akanjs": patch
---

A new form brought back from its draft is no longer stored twice. Where the line dropped after the server had stored the record, the form said "Cannot reach the server", and pressing again on that page opened the record that was made. Closing the tab lost that: the next visit offered the same form as a draft, and saving it made a second record. The draft of `Load.Edit`, `Model.New` and the other edit shells now remembers the save whose answer never came, and a server answers it with the first record for 24 hours. So does another tab that had the same draft open. A draft that is edited before it is saved is a new record, as before.

API-compatible: `DraftState.pending` has one more optional field.
