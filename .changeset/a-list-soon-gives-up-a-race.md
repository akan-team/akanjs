---
"akanjs": patch
---

On SQLite, a page sorted by one field and filtered by a range or by several values of another is read in half to a third of the time where most rows match and the newest ones do not: 480 ms in place of 1,040 ms at a million rows of which the oldest 70 % match. It was looked for along both ways, again and again, before the longer look was over. The index now tells first whether more than half of the rows match, and then the list is read along its sort at once. Any other list reads as before, and the rows and their order are the same.
