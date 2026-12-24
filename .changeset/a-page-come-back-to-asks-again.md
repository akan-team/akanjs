---
"akanjs": patch
---

In a phone app a page that failed stays in the stack, and whoever came back to it met the old notice until they pressed
"Retry", though the server was fine by then. It is now asked again as the visitor comes back, by a tab, a link or a
Back, and shows its loading state meanwhile. This holds for a route's guard or render that failed, for a page that
crashed as it drew, and for a `Load.*` part whose read failed.

Back and Forward pressed in quick succession on a busy phone no longer end on a page that stays on its loading mark.
