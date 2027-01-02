---
"akanjs": patch
---

The count of a live list, and its number of pages, no longer stays one too high after a person adds a row that lies outside the page on screen. It happened where the answer to the save came after the row's own live event and a read of the list, such as in a list whose rows have a field of their reader's own, and a save that goes on to do something else.
