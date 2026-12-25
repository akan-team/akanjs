---
"@akanjs/devkit": patch
"akanjs": patch
---

Under `akan start`, saving a service or a `srvkit/` file could still reload the open page, and what was typed was lost.
It happened when the last page, signal or dictionary save before it was of a signal or a dictionary, and the page
reconnected while the server that starts again was still loading that build: the larger the app, the likelier. A page
that reconnected in that moment could also go back to what it showed when `akan start` began, until the next save. The
server now greets open pages, and draws new ones, only once it runs the last build.
