---
"akanjs": patch
---

A live list notices sooner that its connection went silent without closing, as when a phone changes networks or a proxy drops it without a word. It stood still for up to three minutes, even on a line that worked again. A page in view now asks its socket every 22 seconds whether it is there, and opens a new one when 45 seconds pass without an answer, so what was missed is on the screen within about 70 seconds. A hidden page asks every 45 seconds, as before.

The socket is replaced only if the server answers a small request at the same time. A server that stands still for a while, or a line that carries nothing at all, keeps its sockets, so they do not all connect again at once.
