---
"akanjs": patch
---

An app can appear in Android's share sheet and take text, links and files from other apps. `native.incoming` in
`akan.config.ts` names what it takes and the page that shows it; `useIncoming()` from `akanjs/webkit` lists what arrived
for the signed-in account and `done(id)` removes an item. An installed web app takes text and links with
`shareTarget()` from `akanjs/client` in its manifest.

API-compatible: `native.incoming`, `useIncoming`, `shareTarget` and `akanjs/client/native/incoming` are new; nothing
that was there changed.
