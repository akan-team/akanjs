---
"akanjs": patch
---

A retried call is not lost to one request that hangs. `retry` shared one `timeout` among its tries, so a connection that
died, or a proxy that held the request, kept the first try until the whole budget was gone and the next was never sent.
`retry.tryTimeout` limits how long one try waits for its answer to begin, and then for each next piece of it. A stream
on its way is not cut, the last try gets all that is left, and `timeout` stays the limit of the call.

A query with a `retry` policy gets fifteen seconds a try without naming it. An endpoint that declares a longer `timeout`
gets that long. If a query of yours takes longer than fifteen seconds to answer and declares none, declare it, or name
`tryTimeout` (`false` for no limit). A mutation has no limit unless you name one, and an upload never has one. A call
with no `retry` is unchanged.

API-compatible: `RetryPolicy` gains the optional `tryTimeout`.
