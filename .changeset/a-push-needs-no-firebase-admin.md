---
"akanjs": patch
---

`libs/util` sends pushes to Android and browsers without `firebase-admin`: it signs in with the service account in
`pushNoti.firebase` and asks FCM itself. A phone gets the same bytes, and a dead token is told by the same codes.

- A private key that cannot be read still stops the start; the error now names the account.
- A push FCM took no word about for 15 seconds goes again only under a `tag`, where the second takes the first one's
  place. The package sent any of them again.

API-breaking: code of your own that imports `firebase-admin` calls `initializeApp` itself, which `libs/util` no longer
does; in a new workspace, run `bun add firebase-admin` first. If none of yours imports it, run
`bun remove firebase-admin` once you have taken the new `libs/util`.
