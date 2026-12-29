---
"akanjs": patch
---

In an app, a page with other letters than those of English in its address, or a space, as `/한글`, no longer loses what
was pressed on it. Such a page wrote its address with `router.replace(…, { shallow: true })`, as `router.getPath()` or
`window.location.pathname` gives it, while the page pressed was still loading. That page was then given up. A `push`
that changes only the query of such a page no longer lays a second copy of it over the first.

A `push` of the app's own code that waits until a page has slid in, and a `replace` right after it, leave the page
they were called on in the way back, as two moves of a press do.
