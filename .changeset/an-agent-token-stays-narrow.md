---
"akanjs": patch
---

In `libs/shared`, a token minted for an agent (it names a client or the resource it was issued for) no longer lends its
user or admin identity to a browser session made with it. Tokens of the built-in OAuth server never could, as they carry
no session of the other identity; an app that mints its own agent tokens with one could turn a narrow token into a
session.
