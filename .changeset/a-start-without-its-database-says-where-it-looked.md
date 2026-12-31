---
"akanjs": patch
---

A server that cannot reach its Redis or its Postgres at the start ends with one line: the address it tried, to check `REDIS_URI` or `POSTGRES_URL`, and what came back. For Redis it said "Connection is closed." under a stack of minified code, and a password that Postgres or PgBouncer refuses came with such a stack too. A server with several replicas goes on trying, as before. The line holds no password. A name with several addresses, such as `localhost`, tells the reason for each; it came out empty. What Redis's refusal hands on as its cause is the message alone.

API-compatible: two internal classes gain a static method each; nothing is removed or renamed.
