---
"akanjs": patch
---

What a pubsub endpoint registered with `ws.on("unsubscribe")` or `ws.on("disconnect")` runs in two cases that lost it:
when the same socket subscribes to a room it already holds, and when the room could not be joined, as while the broker is
away. A count of open screens, for one, stayed up for good.

API-compatible: `WebSocketExecutionContext` gains `succeed(before)`, which the server calls.
