---
"akanjs": patch
---

A live room asked for with a very long argument takes more than one of the rooms a websocket and a caller may hold: one for each 65,536 characters of its subscribe. A list of 2,000 ids still fits in one. So `liveRoomLimit` holds for the memory of the rooms too, not for their count alone. A room keeps only the arguments its endpoint declares, and leaving one takes the same short time however many others the websocket is in.

API-compatible: `WebsocketRoute` is internal, and what it takes gains an optional field.
