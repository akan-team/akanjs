---
"akanjs": patch
---

A navigation guard that is taken away before it has answered no longer takes the visitor off the page they went to
since. A guard from `router.addNavigationGuard` or `useNavigationGuard` may save a form as the visitor leaves, and be gone
as soon as nothing is left to save. A link pressed in that time opened its page, and then the page asked for first opened
over it. Now the later one stays, as it does while the guard is there. It is so for a `router.back()` and the browser's
back as well. An address on the same page is no later one: a button that answers the guard may take its editor off the
address too, and the visitor still leaves.

One that never answers, as when the page goes while its dialog is open, no longer holds up every guarded move of the pages
after it, nor of the same page opened again.

A guard that answers later has the browser's back or forward undone while it thinks, and made again once it lets it through.
A link pressed in the moment it is made again is no longer lost while that guard is there: its page opens over the one the
browser goes to. Where the guard is gone by then, the link may still be lost.

In an app, a page with `transition: "none"` that calls `router.back()` by itself, just as the visitor goes back from it, no
longer takes the page under it away too.
