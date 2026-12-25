---
"akanjs": patch
---

Closing a window that is a page of its own shows the page below at once. A web page left behind was kept already, but
two kinds of it were asked for again on every Back, whole and with a visible wait: a page drawn inside other layouts
than the window's, and a page whose query was changed in place with `{ shallow: true }`, such as a drawer or a tab. Both
are now drawn from what is kept, at the scroll position they were left at. As before, a page asked for more than 15
seconds ago, or before this tab wrote something, is asked for again behind what is shown, and what is typed meanwhile
stays.

What a visitor may no longer see is not drawn again. Once the server refuses a page it had let in, everything kept is
dropped, not that page alone, and a page that is gone gives way to the not-found page. A refresh cut short by a query
changed in place is asked again, where the page used to stay as it was, and a move whose page a refresh laid anew
before it was drawn no longer leaves the loading bar running.

The last 16 pages are kept instead of 32, which on the documentation site is 3 MB of memory instead of 6.

API-compatible: the options of `__AKAN_RSC_NAVIGATE__` gain the optional `rendered`.
