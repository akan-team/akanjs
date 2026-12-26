---
"akanjs": patch
"@akanjs/devkit": patch
---

A `query`, `mutation` or `message` declared with no `.exec()` stops the server at its start, which names each one. Until
now the server started with a warning, and every call to it failed. A `pubsub` may still go without one. `akan verify`
names them before the start: as a type error, which used to end before it reached the name, and in its `server` step
where the code went round the type, with `as any` for one.

API-breaking: give every `query`, `mutation` and `message` an `.exec()`; code that switches over every
`SignalDeclarationErrorCode` gains `missingHandler`.
