---
"akanjs": patch
---

On PostgreSQL, a write by query that names `updatedAt` stores that value, as it does on SQLite. The statement used to assign the column twice, and PostgreSQL refused it.
