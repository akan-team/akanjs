---
"akanjs": minor
---

Server on/off env flags now all read the same way: `1` or `true` turns a flag on, `0` or `false` turns it off, in
any case and with surrounding spaces ignored. Two flags behave differently as a result: `AKAN_LOG_TO_FILE=false` now
disables file logging (before, only `0` did), and `AKAN_LOG_STREAM=true` now forwards every log level (before, only `1`
did). `AKAN_SSR_WAIT_FOR_ALL_READY` also accepts `true` now, and `AKAN_MCP_RATE_LIMIT` accepts `FALSE`/`OFF` in any
case. Numeric env values that are not positive numbers (for example `AKAN_OPS_SNAPSHOT_KEEP=0`, or a fractional
`AKAN_LOG_MAX_FILES`) now fall back to the default instead of being rounded or clamped, and an empty
`AKAN_MCP_CONCURRENT` no longer means "no in-flight cap".

`AKAN_SUPPRESS_LATE_REDIRECT_STDERR` is removed: the server no longer replaces `process.stderr.write` while a page
with a late redirect renders. The expected
"Connection closed." error from a late redirect was already kept off stderr by the renderer itself. Remove the
variable from your deployment if you set it.

The child `ready` IPC message no longer carries `healthPath`, which nothing read. `McpRateLimiter.fromEnv()` is
removed; the MCP rate limit env is read by the server's own MCP option parsing, as before. `McpRouterProps` now
extends `McpServerOption` (minus `enabled`) and keeps the same fields.
