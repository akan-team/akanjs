---
"akanjs": patch
"@akanjs/devkit": patch
---

A `pubsub` subscription takes `onJoined`, called once when the server first accepts it. What is published between a
page's first read and that moment never reaches the page, and nothing said when to read again: `onResync` runs only
after a dropped connection. A `.live()` list already closed this gap by itself and is unchanged.

API-compatible: `onJoined` is an optional field, and a subscription without it behaves as before.
