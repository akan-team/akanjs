---
"akanjs": patch
---

A page that changes before all of it has come to life no longer ends in React's hydration error (#418), as a reload on
a busy machine could. A late part that reads `usePageLocation()` starts with the query the server drew it with, and then
follows a shallow move made meanwhile. The frame's own element for windows comes to life no later than the page that
fills it, and `Portal` waits until the part its host stands in has arrived and come to life. Before, React drew such a
part once more, and what had been put into the host was gone.
