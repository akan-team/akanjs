---
"akanjs": patch
---

On the way to a page of a newer version, the page still on the screen keeps its words. The newer version's texts used to
go in as soon as they came, and those of the pieces already open on the page after them, so a page drawn again in
between could show a key such as `report.title`. All of them now go in at one stroke. Where one of the new page's own
text files does not come and the move fails, the page on the screen keeps the texts it has. The move takes no longer for
it.

A piece that waits for its texts no longer uses up the browser's connections while a server hangs. Each try opened one
more, and over HTTP/1.1, where a browser opens six to a server, no link of the tab worked after about a minute. A
request for the newest version's texts now ends after 10 seconds without a further piece of the answer, and a try that
is still under way is waited for, not repeated. A slow line that still receives keeps its request.
