---
"akanjs": patch
---

A row that leaves a `.live()` list is taken out of `<model>Selection` too. When a colleague removed a chosen row, or changed it so that it no longer matches, the row went from the screen and stayed chosen: the count of chosen rows said one more than the ticks, nobody could untick it, and an action on the chosen rows still named it, which a service that loads them refuses as a whole.
