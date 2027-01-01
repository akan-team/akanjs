---
"akanjs": patch
---

A chat goes back to being short once its reader is back at its end. Whoever had loaded older messages once, in a live list inside `<InfiniteScroll reverse>`, kept every message that came from then on: a chat left open at its end for 5,000 messages held 5,160 of them and took longer with each one.

Now the messages far above the screen go half a second after the person stands still at the end, if new ones came meanwhile. Nothing moves on screen, and who reads further back finds them again. None go under a finger, in a fling, while text is marked, while more are being loaded, or while the focus, a text being written or something that plays is in one of them. A list that loads downward keeps what was loaded, and so does one drawn in an order of its own (`sort`) or in groups.

The list that `Load.Units` scrolls by itself on a phone does the same with `reverse`, and no longer moves the text under somebody who reads older rows.
