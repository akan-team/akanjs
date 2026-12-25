---
"akanjs": patch
---

`libs/util` sends pushes to Android and browsers without `firebase-admin`: it signs in with the service account in
`pushNoti.firebase` and asks FCM itself. A phone gets the same bytes, and a dead token is told by the same codes.

- A private key that cannot be read still stops the start; the error now names the account.
- A push FCM took no word about for 15 seconds goes again only under a `tag`, where the second takes the first one's
  place. The package sent any of them again.

API-breaking: if your own code imports `firebase-admin`, run `bun add firebase-admin` once you have taken the new
`libs/util`, and call `initializeApp` yourself, which `libs/util` no longer does. If none does, run
`bun remove firebase-admin`.
