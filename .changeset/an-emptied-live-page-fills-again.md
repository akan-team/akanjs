---
"akanjs": patch
---

A page of a live list fills again after all its rows have left. Where more rows waited behind it, it stayed empty, as if there were none, until something else had the list read again. It is now read again by itself: at once after the person's own removal, and after the usual short wait when somebody else removed the rows.

The count of a live list no longer falls too low. A row that came and left again before the list was read for it was taken off the count without ever having been added, in a live list that is shown in an order its `.live()` does not name.
