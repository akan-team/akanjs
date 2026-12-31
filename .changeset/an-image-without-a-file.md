---
"akanjs": patch
---

An `Image` whose file is missing keeps the shape of the box it was given. What stands in for the picture was one square pixel, so `width={160} height={90}` became 160 by 160 as soon as it had loaded: a list of articles without covers grew row by row while it was read, and a search engine counts such a jump against the page. The stand-in now has the shape of `width` and `height`. An `Image` with one of the two alone, or whose class sets both sides, is drawn as before.
