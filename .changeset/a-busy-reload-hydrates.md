---
"akanjs": patch
---

A page that changes before all of it has come to life, as on a reload on a busy machine, ends in React's hydration error
(#418) in fewer cases. A late part that reads `usePageLocation()` starts with the query the server drew it with, and then
follows a shallow move made meanwhile. The frame's own element for windows comes to life before the page that fills it.
`Portal` fills a host in a late part once that part has come to life, which it notices within a second or so, and it also
finds a host that appears up to about five seconds after it. A part that has not come to life by then gets the content
all the same, as before.
