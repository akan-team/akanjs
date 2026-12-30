---
"@akanjs/devkit": patch
---

fix: the `add-mutation` workflow marks the ownership check for a mutation guarded by `Every`

A mutation guarded by `User` got a TODO in its service where a caller who may not touch the record must be refused, and
a test to fill in. One guarded by `Every` or by `Every,Person`, which any signed-in account passes as well, got neither.
