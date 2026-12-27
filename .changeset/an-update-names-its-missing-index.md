---
"akanjs": patch
---

The `QueryPlan` warning reads the new statement of `updateOne`: it names the index a filter lacks, as in 4.0.3, and is
silent where an index found the rows.
