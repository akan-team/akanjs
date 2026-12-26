---
"akanjs": patch
---

A page shown from memory is read again alone where a move to it would draw it alone. Going back to a page with
`rscPatchHeadSafe: true` after a write, or after 15 seconds, showed what was kept and then always asked for the page with
every layout above it. That second reading now names the layouts drawn last, and the server answers with the page alone
when they hold for it. It is laid under those, also where the page from memory had brought back older ones. Guards run as
before, and a refusal still forgets what was kept.
