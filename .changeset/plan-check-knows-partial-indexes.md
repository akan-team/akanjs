---
"akanjs": patch
---

The query-plan check no longer reports a read along an index that holds only some rows (`schema.index(fields, { where })`)
as reading every live row.

API-compatible: the new `StatementPlanner.partialIndexes` member is optional, so an existing planner still type-checks.
