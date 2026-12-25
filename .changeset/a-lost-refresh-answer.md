---
"akanjs": patch
---

In `libs/shared`, a phone that loses the answer to a session refresh stays signed in. When the answer never arrived (a
tunnel, an app the phone closed) and the page asked again, every session of the account ended, on every device.

- The page now names each refresh with a random id, keeps it until an answer arrives and sends it again with the same
  token, and the server answers that id again.
- A page load after such a break carries the id on, so it renews the session instead of ending it.

API-compatible: `fetch.refreshJwt` and `fetch.refreshAdminJwt` take an optional second argument `attemptId`, and
`refreshSession(scope, refresh)` passes it to `refresh` as the second argument. An app that wraps the call hands it on.
`isFinalRefreshError` is exported from `@libs/shared/common`.
