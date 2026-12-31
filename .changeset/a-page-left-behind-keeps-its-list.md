---
"akanjs": patch
---

In an app, two pages that draw the same list with other arguments no longer show each other's rows. A page left behind keeps its rows, its page numbers and its count, with what was saved or removed meanwhile, and shows them from the first frame on the way back, while the list is read once more. A page drawn again behind the one in front no longer empties the list in front or stops its live updates. Once somebody else signs in or out, a page left behind shows its loading state until its list is read for them.
