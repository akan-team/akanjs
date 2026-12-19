---
"akanjs": patch
---

A websocket client that cannot keep up now holds its replica back through the gateway instead of being closed at the gateway's 1 MiB, so a `pubsub(Binary)` room coalesces there too. A coalescing room now sends nothing while a subscriber is behind and then only the newest frame, where it used to send every frame and repeat the newest. A `"queue"` subscriber further behind than `AKAN_WS_BACKPRESSURE_LIMIT` (1 MiB by default) is disconnected on every server, where a replica used to drop frames silently past 16 MiB.
