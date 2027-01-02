---
"akanjs": patch
---

A page that a server tells to wait for weeks waits, and no longer asks again at once.

A `rateLimit` with a window of a month refuses a caller over it with the seconds until the month is over. A browser's timer takes 24.8 days at most and ends at once where it is given more, so a list that a page reads again by itself, as a live list does, was asked for hundreds of times a second until the page was left. Now the page waits for as long as a timer does and then asks once. The same holds for a server that is away and names such a wait.

API-compatible: no declaration changed.
