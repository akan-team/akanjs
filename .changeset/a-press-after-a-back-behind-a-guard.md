---
"akanjs": patch
---

A page pressed just after a navigation guard has let the browser's own back through opens. The back was made all the
same, and took the page away again. While the browser undoes such a back, the guard's `from` is the page on screen, not
the one the back leads to.
