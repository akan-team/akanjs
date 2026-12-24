---
"akanjs": patch
---

An open page no longer dies when a second save lands while `akan start` is still restarting its backend for the first.
The page's refresh failed, and it reloaded at once onto a server that was gone, which left the tab on the browser's own
"can't be reached" page until someone reloaded it. It now reloads once the restarted server answers. Only the dev
client changes; a production page behaves as before.
