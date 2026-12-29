---
"akanjs": patch
---

On Postgres, `latestPer` gives a row once when its filter names a value twice. `latestPer({ room: q.oneOf(["a", "b", "a"]) }, { by: "room" })` gave the newest row of room `a` two times where an index holds each room's rows by date. SQLite gave it once.
