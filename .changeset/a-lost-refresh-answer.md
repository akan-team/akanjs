---
"akanjs": patch
---

In `libs/shared`, a phone that loses the answer to a session refresh stays signed in. The server hands a refresh token's
successor out once: when the answer never arrived (a tunnel, an app the phone closed) and the page asked again after ten
seconds, that read as a stolen token and ended every session of the account, on every device.

- The page now names each refresh with a random id, keeps it until an answer arrives and sends it again with the same
  token. The server answers that id again, however late, until the successor has been used once.
- A token copied without the id is still caught ten seconds after its first use, as before.
- A page load after such a break carries the id on, so it renews the session instead of ending it.

API-compatible: `fetch.refreshJwt` and `fetch.refreshAdminJwt` take an optional second argument `attemptId`, and
`refreshSession(scope, refresh)` passes it to `refresh` as the second argument. An app that wraps the call hands it on.
`isFinalRefreshError` is exported from `@libs/shared/common`.
