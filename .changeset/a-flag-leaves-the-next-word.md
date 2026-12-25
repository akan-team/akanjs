---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

The `akan` command does what the line says, or says why not:

- **A flag no longer takes the word after it.** `akan lint --fix shop` read `shop` as the value of `--fix`, so it linted
  without fixing and chose the target itself. Only `true` or `false` is the flag's value now; `shop` is the target. `yes`,
  `no`, `on`, `off`, `1`, `0` and `True` after a flag are refused with exit 2: `no` and `0` used to turn the flag off, and
  so did `yes`. Write `false`. A number option that is not a number (`--timeout abc`) is refused the same way, and
  `--verbose false` is off.
- **`akan mcp` keeps to the protocol.** What a tool writes or an `akan.config.ts` prints goes to stderr instead of between
  the answers, and so does the reason the server did not start. A Korean argument in a large request is no longer damaged
  where a chunk cuts a character, and `ping` is answered at once, also while a tool call runs. `Content-Length` framing,
  which MCP does not have, is gone: one message a line. `akan mcp-call` and `akan pipeline plan` print their JSON alone.
- **`akan update` does not go to an older release unasked.** On an `rc` newer than `latest` it changes nothing and names
  the tag the workspace is on; `akan update --tag latest` goes back. The workspace moves first and the global CLI after it,
  and a failure says which of them has moved and what finishes the rest.
- **`akan start` on a port that is held ends.** It built the app, restarted the backend four times and then waited for good.
  It now starts nothing and names the holder, with exit 4 when this app already runs there and 2 for anything else.
- **A build takes `akanjs` from the workspace.** With a global `akan` one patch away, the render worker, the console, the
  recorded akanjs version and the versions of its dependencies came from the CLI's own install.

API-compatible: `akanjs/server/routing/serverLimits` is a new entry, for the CLI.
