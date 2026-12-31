---
"akanjs": patch
---

In an app, two pages that draw the same list with other arguments no longer show each other's rows. A page left behind keeps its rows, its page numbers and its count, with what was saved or removed meanwhile, and shows them from the first frame on the way back, while the list is read again: a page of rows alone reads once, and going back to 1,300 loaded rows takes three list reads. A page drawn again behind the one in front no longer empties the list in front or stops its live updates. A page left behind reads its list again once somebody else is signed in, also where both pages show the same list. A new nickname or role is the same person and empties no list. Going back between two pages of one live list leaves its room open. A list that is refused as somebody signs out says so only if its page is still there a second later.
