---
"akanjs": patch
---

**A live list shows a new row whatever it is sorted by.** `.live()` placed a row only under a sort its `sort` option
names, `["latest"]` by default. Under any other sort, and with `fallback: "invalidate"`, nothing changed on screen until
the page was loaded again. The list is now read again within a second, once for all rows that came meanwhile, and up to
five seconds apart while writes keep coming. From a hundred viewers on, their reads are spread over ten milliseconds for
each of them. The rows stay on screen while it reads. It waits while the person scrolls, types or drags, for ten seconds
at most, and for a hidden tab to be shown, and stops when the page is left. One's own new row is read at once. To have a
row placed without a read, name the sort: `.live({ sort: ["byName"] })`.

None of this depends on the visitor's clock. With a clock behind the server's, a live list that was shown again, or that
missed a read while the server was away, also kept its old rows until that clock had caught up; now it is read.

**A picture uploaded to the default storage shows in `Image` and `Field.Img`.** It answered 400 in development and 404 in
production. The image optimizer now reads the file through the route that serves it, without the visitor's login and on
every request, so a file that was removed or closed off is not served from the cache. What the route refuses is left to
the browser. The library's disk storage stores the address without the host in development too, under the app's own API
prefix; rows that hold `http://localhost:8282/api/localFile/getBlob/…` keep working, also on another port or a phone, and
so do rows that hold `/api/localFile/getBlob/…` in an app with another prefix, as 4.0.0 stored them. An address of any
other endpoint goes to the browser as it is. A remote image on a private address is refused with a message
that names `images.dangerouslyAllowLocalIP`.

API-compatible: `LiveEventPayload.viewers` is optional and `StoredFileUrl` is a new export, so existing code keeps
compiling.
