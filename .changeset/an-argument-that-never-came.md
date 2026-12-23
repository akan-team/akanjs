---
"akanjs": patch
---

A `.with()` argument that is required is refused when it resolves to `null` in a promise too. Only one that answered
`null` at once was, so an asynchronous argument could hand a handler the `null` its type leaves out.

A call refused on one argument while an earlier one is still being read, such as a webhook's body, no longer leaves an
unhandled rejection when that read fails afterwards.

API-compatible: an endpoint that takes `null` from an asynchronous argument declares it with `{ nullable: true }`, as its
type already asked.
