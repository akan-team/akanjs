---
"akanjs": patch
---

A page of a list fills again after its last row was removed, in every list and not only a live one. Where more rows waited behind it, it stayed empty, as if there were none. It is now read again by itself: at once after the person's own removal, and after the usual short wait when somebody else removed the rows of a live list.

The last page of a list gives way to the page before it once it is empty. It stood empty on a page that no longer was, and where one page was left the pager was gone with it. A refresh kept it there, also after an action that removed many rows. It now shows the last page there is, also where a person removed the last row on its own page and went back to the list. A page number that the route gave to the list stays, as the address may name it, and so does one that a refresh is called with.

The count of a live list no longer falls too low. A row that came and left again before the list was read for it was taken off the count without ever having been added, in a live list that is shown in an order its `.live()` does not name. A row that the person removed was taken off twice where the list was read again before the news of the removal came.
