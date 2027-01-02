---
"akanjs": patch
"@akanjs/devkit": patch
---

A `unique` index that names `removedAt` among its fields refuses no duplicate, since `removedAt` is empty in every
document in use. Nothing said so: a class opened twice was stored twice. The server now warns at boot, and names the
index to declare instead, with `where: { removedAt: null }`.
