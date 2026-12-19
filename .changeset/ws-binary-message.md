---
"akanjs": patch
---

A websocket `message` whose `Binary` arg is handed a `Uint8Array` now sends the bytes in one binary frame, the other args in a JSON header, instead of base64 inside JSON. A server older than its client answers that frame 400 `invalidMessage`, so update a separately deployed server before the clients that call it.
