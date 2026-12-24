---
"akanjs": patch
---

A page showing `Loading.ProgressBar` loads about 16 KB less JavaScript. The bar moves with a CSS transition instead of an
animation library, stands at its value in the server's HTML instead of at zero, and keeps still for people who asked
their device for less motion.
