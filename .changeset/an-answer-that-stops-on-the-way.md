---
"akanjs": patch
---

A query whose answer stops on the way is asked again. `retry.tryTimeout` ended with the answer's head, so a body that
stalled after it held the call until its whole `timeout` was gone. A retried query now gives up a body that brings no
byte for `tryTimeout`, fifteen seconds at the most, and sends the next try. A slow body is not cut as long as it moves.

A query's answer that breaks off is `base.error.serverUnreachable`, which `retry` tries again; it was
`base.error.unexpectedResponse`, which it does not. A mutation is never sent again for either: its handler has run, and
the server cannot tell a second try from a new call when the caller has no identity. Streams, pubsub and uploads are
waited for as before.

The wait between two tries ends early when the browser is back online or the tab is shown again, unless the server
named the wait itself (a 429).

`isUnreachable(error)` in `akanjs/common` says whether a call failed on its way rather than by the app's refusal, and
`LineReturn` runs what is owed when the line is back.

API-compatible: `isUnreachable` and `LineReturn` are new.
