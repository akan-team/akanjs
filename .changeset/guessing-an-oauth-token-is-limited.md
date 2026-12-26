---
"akanjs": patch
---

In `libs/shared`, `/oauth/token` and `/oauth/revoke` take a limited number of calls. A code or refresh token that no
client holds, or that belongs to another client, counts on the address it came from: 120 a minute, then 429
`too_many_requests` with `Retry-After`. A token its client does hold counts on itself, 10 a minute, and is never
refused for what others behind the same proxy do.

`/oauth/authorize` takes 120 requests a minute from an address.

API-compatible: `OauthService.exchange` and `revoke` take the caller's address as an optional second argument.
