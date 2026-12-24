---
"akanjs": patch
---

With `option.setMcp({ search })`, one `findTools` call cannot hold the server. Every word of the query was compared with
every word of every tool, so a query of 50,000 words over 100 tools took 13 seconds during which nothing else was
answered. A query is now read for its first 1,000 characters and 32 different words.
