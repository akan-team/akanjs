---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

The first page after `akan start` comes sooner: the client code of every route is built while the server's own first build
runs, where it began only once somebody asked for a page. The search for the app's client components runs once at a start
instead of twice. "ready" may be said a little later than before, and the page is there well before it was. A file saved
while the server starts is built again before a page is served from it.
