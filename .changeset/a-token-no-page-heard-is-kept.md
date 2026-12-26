---
"@akanjs/native": patch
---

A desktop app whose push token changed while no page listened to the event `token` of `akanjs/client/native/push` hands
it to the first page that does, as a phone does. It was lost before, which happened to an app that moved to another server.
