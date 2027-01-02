---
"akanjs": patch
---

`InfiniteScroll` around a `Load.Units` goes on loading while its rows do not fill the screen. Before, a list with few or
short rows on a tall screen stopped after the second page: nothing was left to scroll, so nothing asked for the rest. The
same happened to somebody who jumped to the end with the End key or the scroll bar just as a page came in, and with
`reverse` to somebody who jumped to the top with Home. A page of which the app hides every row ends the loading there, as
before.
