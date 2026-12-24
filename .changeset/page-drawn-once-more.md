---
"akanjs": patch
---

A page whose RSC worker dies while drawing it is drawn once more instead of failing.

A worker that runs out of memory or is killed took every page it was drawing with it: each answered 500. When none of a
page was sent yet, the replacement worker now draws it, for a page load and for a navigation. The reader waits for the
new worker, about half a second, and sees the page.

- Once only: a page that ends its worker each time still answers 500, after the second one.
- Only for `GET` and `HEAD`, and not for a caller who has left. A page's `.render()` may therefore run twice for one
  request, as it already could for a prefetch and the visit after it.
- A page of which a part was sent is cut, as before.
