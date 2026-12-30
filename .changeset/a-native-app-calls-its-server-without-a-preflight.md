---
"akanjs": patch
---

A page of another origin than its server, which every native app's page is, no longer pays a CORS preflight for each new
URL it calls. A browser asks before it sends a token to a URL it has not asked about, query included, so nearly every
read with a new argument cost one more round trip than on the web. With 50 ms per round trip, a read with a new argument
took 109 to 115 ms and takes 54 to 57 ms in WebKit and Chromium, as long as from a page of the server's own origin.

Such a page now sends a `GET` or a `POST` as a `POST` of `text/plain;akan=call`, with the call's headers and body inside,
to an address of its own: `GET /api/room/1` is asked for at `/api/_akan/call/GET/room/1`. The server opens it before the
endpoint, so guards, rate limits, deadlines, logs, traces, idempotency, compression and errors are those of the call
itself. It takes such a call only from an origin that a preflight lets in, a native shell or one in
`setCrossSite({ allowedOrigins })`, and never with a cookie. Nothing has to change in an app.

- An installed app finds out by itself: a server says so in its answers, from ten minutes after it started, when no older
  one runs beside it. The first call to a new server still asks, and the page remembers it for its next start.
- An older app calls a new server as before, and a new app an older server, which has nothing at such an address and so
  runs nothing. The page sends a read the usual way at once. A write that meets an older server within 45 seconds of the
  last answer to an enclosed call, as during a rollback, fails once as an unreachable server does.
- A redirect is told to the page, which follows it. A call that is moved to another host goes there without the caller's
  token.
- An app that another server hosts gets such a call opened: its host reads it before `admit`.
- Uploads, `DELETE`, a body over 64 KB, `keepalive` calls, headers of your own and reads with an `ETag` or a lifetime go
  the usual way, as do all calls of a page of the server's own origin and of a server.
- A proxy in front sees a `POST` to `/api/_akan/call/…`. A rule for an endpoint's own path, for a method or for
  `Authorization` has to know this address.

A built page also connects to its server while its scripts still load, which in WebKit saves the first call the time a
connection takes.

API-compatible: `ServerLimits`, which the framework alone constructs, has one static method more, `readText`.
