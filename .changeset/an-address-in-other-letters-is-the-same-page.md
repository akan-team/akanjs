---
"akanjs": patch
---

In an app, a page with other letters than those of English in its address, or a space, as `/한글`, no longer loses what
was pressed on it. Such a page wrote its address with `router.replace(…, { shallow: true })`, as `router.getPath()` or
`window.location.pathname` gives it, while the page pressed was still loading. That page was then given up. A `push`
that changes only the query of such a page no longer lays a second copy of it over the first. A reload on it keeps the way back.

A `push` of the app's own code that waits until a page has slid in gives way to a `replace` right after it, as it does
where no page slides. The page they were called on stays in the way back, and a `replace` to the page on screen gives
the `push` up.
