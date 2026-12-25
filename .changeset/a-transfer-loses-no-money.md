---
"akanjs": patch
---

The docs' sample of a transaction, points moved from one wallet to another, saves with `{ refuseOverwrite: true }` now. On Postgres another request can write a row between your read and your save, also inside `this.transaction()`: two transfers at once left one of them out of the balance. If your code is made like the old sample and runs in `cluster` mode, add the option to its saves.
