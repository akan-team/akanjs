---
"akanjs": patch
---

A `query`, `mutation` or `message` declared with no `.exec()` stops the server at boot with `missingHandler`, naming
each one. It was a warning, and every call to it failed. A `pubsub` may still go without one.

API-breaking: give every `query`, `mutation` and `message` an `.exec()`; code that switches over every
`SignalDeclarationErrorCode` gains `missingHandler`.
