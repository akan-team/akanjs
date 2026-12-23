---
"akanjs": patch
---

An endpoint call with a small answer costs the server about a quarter less CPU. Every JSON answer was read back through a
stream to learn its size before deciding whether to compress it. The server now keeps the text it has just written, so an
answer under 1 KB leaves as it was built and a larger one is compressed from that text. What a caller receives is the same.
