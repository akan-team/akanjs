---
"akanjs": patch
---

A NUL character (U+0000) in what a caller sends no longer fails the endpoint. No database mode stores a string that
holds one, so a query now answers as if it had been compared:

- Text search takes it as a space. On SQLite it ended the search expression and the call failed with a 500.
- A filter by such a string matches nothing, and one that excludes it excludes nothing. On Postgres the call failed with
  a 500, and with it every load batched into the same statement. A range (`gt`, `between`, …) is refused with a 400.
- Raw SQL given one on Postgres fails with the 400 `unstorableValue`, as storing one does.
