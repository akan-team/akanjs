---
"akanjs": patch
---

A page of another origin than its server, which every native app's page is, no longer pays a CORS preflight for each new
URL it calls. A browser asks before it sends a token to a URL it has not asked about, query included, so nearly every
read with a new argument cost one more round trip than on the web. With 50 ms per round trip, a read with a new argument
took 109 to 115 ms and takes 54 to 57 ms in WebKit and Chromium, as long as from a page of the server's own origin.

Such a page now sends a `GET` or a `POST` as a `POST` of `text/plain;akan=call` to the endpoint's own URL, with the
call's method, headers and body inside. The server opens it before the endpoint, so guards, rate limits, deadlines, logs,
idempotency, compression and errors are those of the call itself. It takes such a call only from an origin that a
preflight lets in, a native shell or one in `setCrossSite({ allowedOrigins })`, and never with a cookie. Nothing has to
change in an app.

- An installed app finds out by itself: a server says so in its answers, from ten minutes after it started, when no older
  one runs beside it. The first call to a new server still asks, and the page remembers it for its next start.
- An older app calls a new server as before, and a new app an older server. Where a server or a proxy turns such a call
  away, the page sends it the usual way at once.
- Uploads, `DELETE`, a body over 64 KB, `keepalive` calls, headers of your own and reads with an `ETag` or a lifetime go
  the usual way, as do all calls of a page of the server's own origin and of a server.
- A proxy in front sees a read as a `POST` to its URL. A rule by path holds. One by method or by `Authorization` has to
  know this.

A built page also connects to its server while its scripts still load, which in WebKit saves the first call the time a
connection takes.

API-compatible: `ServerLimits`, which the framework alone constructs, has one static method more, `readText`.
