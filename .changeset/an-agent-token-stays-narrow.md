---
"akanjs": patch
---

In `libs/shared`, a browser session made with a token minted for an agent (it names a client or the resource it was
issued for) takes no user or admin identity from it. This concerns only an app that mints agent tokens of its own.
