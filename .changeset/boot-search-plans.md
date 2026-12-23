---
"akanjs": patch
---

A dev server and a test server with many models start sooner. The query plan check asked for the plan of the read that
fills each model's search index, and copied the whole schema anew for each, since every index changes it. That read is the
framework's own and has no index to add, so it is left out of the check.
