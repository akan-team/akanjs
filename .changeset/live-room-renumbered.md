---
"akanjs": patch
---

A `.live()` list that leaves its room and joins it again at once goes on showing new rows. A frame of the room it had
left, arriving before the new room's ack, was taken for the new room's own number, and as many of the first frames there
were thrown away until the page was loaded again (since 4.0.1-rc.1).
