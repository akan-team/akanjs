---
"akanjs": patch
---

An infinite list whose first rows do not fill the screen keeps loading until they do. It loaded one more window and
stopped, and with nothing to scroll there was no way to reach the rest.

`InfiniteScroll` also calls the `onLoadMore` of the latest render. It kept calling the first one, so a handler written as
`() => load(page + 1)` asked for the same page again and again.
