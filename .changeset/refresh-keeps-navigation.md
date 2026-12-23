---
"akanjs": patch
---

A refresh no longer cancels a navigation that is still loading. `router.refresh()` cut the request of a `router.push()` or
a pressed link under way and drew the old page again, so the press was lost. A page asks for a refresh by itself on a
first visit, when its session is renewed or when the server guessed another screen width. The refresh now waits for the
navigation and then runs once, for the page it led to.
