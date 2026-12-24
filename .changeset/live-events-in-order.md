---
"akanjs": patch
"@akanjs/devkit": patch
---

Events, cleanups and cached answers hold what a page and a server count on.

- **A live list ends on the newest write.** Each write told the open lists as soon as its light document was resolved,
  so when a relation or a `resolveField` took longer for the first of two quick writes, the older value came last and
  stayed until the next full read, and a row created and removed at once came back. The events of one document now go out
  in the order its writes finished on that server, and so do the frames of one `pubsub` room in the order they were
  published. One slow document holds up no other. One still resolving after ten seconds is passed by those behind it: a
  live list is then read again, and a `pubsub` frame goes out late. Two servers that write one document at almost the
  same time may still be heard in either order, until its next write or read.
- **What an endpoint's `{ cache }` stores is bounded.** One endpoint stores at most 1 GiB within one lifetime of its
  answers, counted across the servers that share the cache, and no answer over 16 MiB. Past either the handler answers
  each call as before, nothing is stored, and a line in the log says so. `AKAN_ENDPOINT_CACHE_MAX_BYTES` and
  `AKAN_ENDPOINT_CACHE_MAX_ANSWER_BYTES` change both.
- **A cleanup a `message` registers holds only itself.** `ws.on("disconnect", …)` in a `message` handler kept that
  call's whole context until the socket closed. Now it keeps the function alone (about 60 bytes for 1.6 KB before), every
  one still runs at the close, and a key as the third argument, ``ws.on("disconnect", fn, `typing:${chatId}`)``,
  replaces what the same endpoint registered under it before. A socket left holding more than 10,000 is closed, which
  runs them, and the client connects again.
- **An MCP client is told when a call ran out of time.** A call past its `timeout` was reported as failed on the server.
  It now says that time ran out and, for a mutation, that it may still finish and that its result should be read before
  another call.

API-compatible: `ws.on` takes an optional third argument, and `onDisconnect` / `onUnsubscribe` of
`WebSocketExecutionContext` are getters over the same sets.
