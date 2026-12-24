---
"akanjs": patch
---

The window's `akan:auth` event says when another tab changed who is signed in: `event.detail.fromTab` is `true` once this
tab acts for the other account, or for none. Clear there what your stores hold of the account before. A sign-in, a
sign-out or a token refresh of this tab itself has `fromTab: false`.

API-compatible: the event is a `CustomEvent` now, and `"akan:auth"` is typed for `window.addEventListener`.
