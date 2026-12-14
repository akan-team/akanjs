---
"akanjs": patch
---

The built `console-runtime.js` is 15.5KB smaller (63.0KB to 47.5KB), and so is a CSR page's first script, the one
that sends the recorded boot reads (39.8KB to 24.3KB). Neither carries its own copy of the code that gives `String`,
`Boolean` and `Date` their scalar statics any more. Each used to install them a second time, over the copy of the
bundle it runs beside, with its own copy of dayjs. Now `server.js`, which `console.js` loads first, installs them
once for the console, and the page's bundle installs them once for the page. No code needs to change.
