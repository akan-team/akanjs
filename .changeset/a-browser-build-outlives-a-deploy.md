---
"akanjs": patch
"@akanjs/devkit": patch
---

A page of the browser build that a deploy caught while it loaded no longer stays blank. The server that sent the page was
gone before the browser asked for its scripts, and the new one has none of that name. The page now loads itself again,
once for each version, as a server-rendered page does. An installed app has its files beside it and never does this.

API-compatible: no name or option changed.
