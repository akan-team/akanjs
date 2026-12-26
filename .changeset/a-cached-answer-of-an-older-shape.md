---
"akanjs": patch
---

A cached answer of the shape before a deploy counts as a miss. An endpoint with `cache` whose return type had changed
read the answers the version before had kept, until they expired. A new required field made every such call fail with
`Missing value for "isOpen" (Boolean)`, and where the handler had returned a model instance the caller was sent the
field's empty value or default in place of the real one. The endpoint now runs and keeps its new answer.

While servers of both versions run, each sends only answers of its own shape, and dropping a cached answer from either
reaches both. A deploy that leaves the return type as it was keeps its cached answers. The first deploy to this release
starts with none, and a server of 4.0.2 that still runs next to it may log `Cache read failed` meanwhile: it runs the
endpoint instead.
