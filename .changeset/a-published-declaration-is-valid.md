---
"akanjs": patch
---

The published declarations of `akanjs` pass a type check of their own, so an app can set `skipLibCheck: false`. Before, one file was not valid TypeScript, two pointed at a path that does not exist, which turned the base of `SqliteDatabase` and `PostgresDatabase` into `any`, and every import between declarations was refused. An app that does not install the optional `ioredis` or `postgres` still sees those two named as missing.
