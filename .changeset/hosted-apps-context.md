---
"akanjs": minor
---

feat(akanjs): a host names the caller to the app it hosts

Each hosted app used to need its own sign-in, or to trust a header any caller could send. Now `admit` returns
`{ context }`, any JSON value naming the caller, and the app reads it as `HostContext` from `akanjs/signal`.

- `.with(HostContext)` hands an endpoint the value and refuses a call that has none; `{ nullable: true }` gives
  `null` instead. A guard or middleware reads `HostContext.of(context)`.
- A caller cannot send one. The host drops every `x-akan-host-*` request header, from the caller and from `admit`'s
  own `headers`, and the app believes the value only with the token its host made when it started the app
  (`AKAN_HOST_TOKEN`). A server that no host started reads `null` whatever it is sent.
- A socket keeps the value its handshake had.
- `admit` returns `{ headers, context }` where it returned headers.

Upgrade: an `admit` that returned headers returns them as `{ headers }`.
