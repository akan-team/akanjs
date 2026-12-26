---
"akanjs": patch
---

On the way to a page of a newer version, the page still on the screen keeps its words. The newer version's texts used to
go in as soon as they came, and those of the pieces already open on the page after them, so a page drawn again in
between could show a key such as `report.title`. They now go in at one stroke, and a text the newer version's page does
not bring stays as it was until its own file is in. A move that is left for another page puts no texts in under that
one. Where one of the new page's own text files does not come and the move fails, the page on the screen keeps the texts
it has. The move takes no longer for it.

A piece that waits for its texts no longer uses up the browser's connections while a server hangs. Each try opened one
more, and over HTTP/1.1, where a browser opens six to a server, no link of the tab worked after about a minute. A try
that is still under way is now waited for, not repeated, and a request for the newest version's texts ends once the
server falls silent: after 30 seconds before the first piece of the answer, which a server that is only just starting is
slow with, and after 10 seconds between two. Each request that ends so gives the next one twice the time, up to 60
seconds. The tabs whose requests one restart cut off no longer ask again at the same moment.
