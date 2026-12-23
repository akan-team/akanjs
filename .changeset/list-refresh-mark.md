---
"akanjs": patch
---

A list no longer covers its rows while it reads them again. `Load.Units` drew its `loading` element over the list on every
refresh, by default a blurred cover, so a list read again on mount or after a live event blinked; `Data.CardList` swapped
its cards for skeletons and `Data.TableList` dimmed its rows. They now draw it only for another page, filter, sort or
limit, and for a first load. `isRefreshingOf<Model>` in a slice's state tells the two apart.

API-compatible: each slice's state gains one key, and what existed keeps its type.
