---
"akanjs": patch
---

`useNow()` of `akanjs/webkit` answers the time to draw by, for a calendar that marks today, opening hours or a
countdown. A page drawn by the server at 23:59:59 and taken over by the browser at 00:00:01, or one a cache kept since
yesterday, was drawn by two clocks: React drew it anew, or, where only a class or an attribute differed, left the mark
on yesterday without a word. A page now carries the moment it was drawn at. `useNow` answers it on the server and while
the browser takes the page over, and the browser's own clock right after that. A part whose code or data is still
loading keeps the server's HTML meanwhile, and what was typed into it. The time waits for such a part, or for an upload
or a navigation under way, for five seconds at most: after that it is right, and a part that is still not there shows
its loading content.

`useNow()` changes again when a new day begins, `useNow({ every: 60_000 })` on every minute. All of them share one
timer, which rests while the page is hidden. It settles the moment, not the time zone: set `i18n.timeZone`, or see the
notes beside the hook.

In development, the log of `akan start` names `useNow`, `<Time>` and `i18n.timeZone` under a hydration error whose two
texts are times.

API-compatible: the page render request of `akanjs/fetch` gains an optional field, which the server alone sets.
