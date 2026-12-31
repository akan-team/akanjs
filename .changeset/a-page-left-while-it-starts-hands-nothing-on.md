---
"akanjs": patch
---

A page reloaded or left while it was starting no longer hands its router and its stores to the page that comes after. WebKit (Safari, and an iOS or Mac app) goes on evaluating the modules of the page it leaves, and to them `globalThis` is the new page: what they kept there, the new page took for its own. The timers of the page left never fire, so in such a page `router.replace()` did nothing until the next load, and a sheet or a pane it closes stayed open. The document of `akan start` gets the same script.
