---
"akanjs": patch
---

In a phone app a page that failed stays in the stack, and whoever came back to it met the old notice until they pressed
"Retry", though the server was fine by then. It is now asked again as the visitor comes back, by a tab, a link or a
Back, and shows its loading state meanwhile. This holds for a route's guard or render that failed, for a page that
crashed as it drew, and for a `Load.*` part whose read failed.

Back and Forward pressed in quick succession on a busy phone no longer end on a page that stays on its loading mark.

A link tapped while a Back still plays the page's leave opens as soon as its page is drawn, and a further Back leads to
the page the first one led to. It used to open two seconds late, over the page that had left.

A tab left and come back to in one step, as when an app replaces the page twice at once, is no longer taken for one on
its way: what waited for that move to end waited for ever.
