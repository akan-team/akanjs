---
"akanjs": patch
---

A live list left open on a phone no longer grows without end. Once its person had scrolled far enough to load more, a list that loads downward, such as a log with the newest line on top, kept every row that came in from then on, and took longer with each one.

It now goes back to as many rows as the person had loaded whenever 500 more came in, while they stand at its top. Nothing moves on screen, and the older rows load again as they scroll down. Whoever reads further down keeps every row until they are back at the top.

Whatever else on the page reads the rows of that list, `st.use.<model>List()`, sees them go too. How many there are in all is `count` of its insight, as before.
