---
"akanjs": patch
---

A Postgres URL's `max` sizes the connection pool. `POSTGRES_URL=…?max=20`, the form the docs give, opened a pool of one connection, so every query waited behind the one before it: the driver kept the URL's value a string and counted it as a single slot. A URL without `max` was not affected and keeps the driver's default of 10.
