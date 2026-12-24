---
"akanjs": patch
---

`untilAnswered` is a fetch policy for what a page reads by itself, with nobody waiting: a badge, a poll, a list as the
tab returns. `fetch.orderCount({ untilAnswered: true })` is sent again, eight seconds apart at the most and at once when
the line is back, until the app answers. A line that is gone therefore never reaches the caller, and a refusal such as a
403 still does. A mutation, a stream and a call outside a browser ignore it. `untilAnswered` in `@libs/util/common` is
the same policy, ready to spread.

The framework's own background reads use it: a live list catching up after its socket dropped, a list read again on
mount because it had gone stale, and the poll of a file still uploading. A session restored from a stored token, and a
native app's look for a new web bundle, are tried again when the line is back.

`useInterval` leaves out a turn while the promise its callback returned last is still pending, so a poll on a slow line
does not pile up. A callback that returns nothing runs every turn, as before.

API-compatible: `FetchPolicy` gains the optional `untilAnswered`.
