---
"akanjs": patch
"@akanjs/devkit": patch
---

The pages a server draws load less JavaScript. In the example app of this repository, a page loads 4.6 KB less at the median (241.7 to 237.1 KB, compressed) and its page with a form 10.2 KB less (271.1 to 260.9 KB), in one or two files fewer. On a simulated slow phone connection that page answers a press about 0.06 seconds sooner.

- A page with a form loaded the code that reads and checks models twice, and loads it once.
- A page loads the icons it draws. It also loaded those that other pages of the app share with each other.
- What only a server runs while it answers a request, and what only an installed app runs for its keyboard and its choice of server, is no longer in those pages.

Nothing changes in how an app is written.

API-compatible: `akanjs/constant` names one more function, for the framework's own use.
