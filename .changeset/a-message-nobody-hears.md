---
"akanjs": patch
---

A message to a room nobody is in costs the server almost nothing. A server that runs alone, without the gateway or Redis,
read the relations of every message it told a room, listener or none: 2 statements and 33 µs for a document with two
relations, and now 0 statements and 2 µs. A page that lost its connection for up to five minutes still gets what it
missed. Behind the gateway, on Redis and in a desktop app each message is read as before, as a server there cannot tell who
else hears of it.
