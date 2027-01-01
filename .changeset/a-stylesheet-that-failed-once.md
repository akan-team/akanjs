---
"akanjs": patch
---

A page whose stylesheet failed gets its looks back by itself. When the connection broke off just as the stylesheet came, the page stood there as plain text and default buttons until it was loaded again, while its scripts recovered. The stylesheet is now asked for again too: after a second, then after longer waits, and at once when the line is back or the tab is shown again. The same goes for one that a page already open brings.
