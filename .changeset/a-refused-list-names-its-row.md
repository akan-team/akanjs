---
"akanjs": patch
---

fix: a list refused with `base.error.relationNotFound` says which row it is refused for

One row whose required relation points at a removed document fails the whole answer with a 404. The refusal named the
field and the id that is gone, and not the row, which had to be found in the database by hand. Its `details` now hold the
row's id as `heldBy`, and the server's log says it in a line.

API-compatible: `ReturnResolver.resolveReturn` takes one more optional setting, `heldBy`.
