---
"akanjs": patch
---

In `libs/shared`, guessing at `/oauth/token` and `/oauth/revoke` ends. A code or refresh token that no client holds, or
that belongs to another client, counts on the address it came from: 120 a minute, then 429 `too_many_requests` with
`Retry-After`, before the client's metadata is fetched or its secret read. A token its client does hold is never refused
for what others behind the same proxy do; it counts on itself, 10 a minute, so nobody can try client secrets with one.

`/oauth/authorize` takes 120 requests a minute from an address: each one kept a request for ten minutes, without a limit.

API-compatible: `OauthService.exchange` and `revoke` take the caller's address as an optional second argument.
