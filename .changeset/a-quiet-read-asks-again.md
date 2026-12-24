---
"akanjs": patch
---

`untilAnswered` is a fetch policy for what a page reads by itself, with nobody waiting: a badge, a poll, a list as the
tab returns. `fetch.orderCount({ untilAnswered: true })` is sent again until the server is reached: after a second at
first, a minute apart in the end, and at once when the line is back or the tab is shown. A line the browser knows is
gone, or a server that refuses the connection, therefore never reaches the caller. A refusal such as a 403 still does.

A server that is reached but too slow is not asked without end, since it goes on with every read it was sent. The second
try waits 30 seconds for its answer and the third 60, or as long as the endpoint's `timeout` if that is longer, with ten
to thirty seconds between them. After the third the caller gets `base.error.gatewayTimeout`, also when the app itself
answered it. A line that only loses its packets looks the same from the page: nothing fails, no answer comes, and the
read rejects after two to three minutes. Every wait is partly drawn at random, so tabs dropped together do not come back
in step.

Only a page asks without end. Without a `window`, as in a worker, a script or a store test, the read has six tries
within the call's own `timeout`, or those of the `retry` its caller or client names; while a page renders on the server
it is sent once, since a visitor waits for it. A mutation and a stream ignore the policy. `untilAnswered` in
`@libs/util/common` is the same one, ready to spread.

The framework's own background reads use it: a live list catching up after its socket dropped, a list read again on
mount because it had gone stale, and the poll of a file still uploading. A live list whose catch-up was given up is read
once more when the line is back or the tab is shown. So is a session restored from a stored token, and so does a native
app look again for a new web bundle it could not ask for; one that fails to download or install waits ten minutes.

`useInterval` leaves out a turn while the promise its callback returned last is still pending, so a poll on a slow line
does not pile up. A callback that returns nothing runs every turn, as before.

API-compatible: `FetchPolicy` gains the optional `untilAnswered`.
