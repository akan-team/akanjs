---
"akanjs": patch
"@akanjs/devkit": patch
---

The query-plan check now reports a filter no index serves, even on a small database: a plan that narrows only by
`removedAt` while the statement filters further warns with the fields and the `schema.index(...)` line to add. It also
runs during signal tests, as one summary when the test server closes, and never fails a test. `AKAN_QUERY_PLAN_IGNORE`
silences it as before.

API-compatible: the new `StatementPlanner.declaresPath` member is optional, so an existing planner still type-checks.
