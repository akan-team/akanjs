---
"akanjs": patch
---

An app that an Akan host serves no longer logs an error about its MCP sign-in at every start

- Only its host reaches a hosted app, so whether MCP clients are signed in is the host's to say, in `admit` of
  `option.hostApps`. The app leaves "no authorization server is configured" out.
- The host says it instead, once per app and as a warning, where it is true: the app has guarded tools it issues no
  token for, and `admit` let a call to its MCP endpoint through without naming the caller, or there is no `admit`. The
  line names the path and what `admit` has to do.
- An app that runs on its own logs what it did before.

API-compatible: the `ready` message a server sends its parent takes an optional `unsignedMcp`, and `McpRouter` has a
getter `unsigned`. Nothing is removed or changed.
