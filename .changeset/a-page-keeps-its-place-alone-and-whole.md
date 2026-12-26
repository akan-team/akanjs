---
"akanjs": patch
---

A page with `rscPatchHeadSafe: true` keeps what is on it when a move draws it alone and the next one draws it whole, or
the other way round. Such a pair is a filter that only the page reads and then one a layout reads too. React took the two
for different places, so the page was mounted anew: typed words, the scroll place and an open menu were gone, and every
component read its data again.

What a page or a layout renders now reaches React as it was written. Each level's output used to be walked and its
children given keys, again for every layout above, so the keys said how many layouts had been drawn around the page.
