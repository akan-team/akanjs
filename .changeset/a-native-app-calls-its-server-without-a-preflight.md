---
"akanjs": patch
---

`setCrossSite({ enclosedCalls: true })` spares a page of another origin than its server, which every native app's page is,
the CORS preflight of each new URL it calls. A browser asks before it sends a token to a URL it has not asked about,
query included, so nearly every read with a new argument costs one more round trip than on the web. With 50 ms per round
trip, a read with a new argument took 109 to 115 ms and takes 54 to 57 ms in WebKit and Chromium, as long as from a page
of the server's own origin.

It is off by default, and a server that does not set it has no new address and answers as before. Turn it on only where
nothing in front of the server goes by an endpoint's path or by the token, or where those rules name the new address too:
a proxy's `location /api/admin`, a CDN's limit on a sign-in path and a firewall's rule do not see a call that is asked for
there. A limit keyed on the `Authorization` header does not see the token either, as it is in the body.

With it on, such a page sends a `GET` or a `POST` as a `POST` of `text/plain;akan=call`, with the call's headers and body
inside, to an address of its own: `GET /api/room/1` is asked for at `/api/_akan/call/GET/room/1`. The server opens it
before the endpoint, so guards, rate limits, deadlines, logs, traces, idempotency, compression and errors are those of
the call itself. It takes such a call only from an origin that a preflight lets in, a native shell or one in
`setCrossSite({ allowedOrigins })`, and never with a cookie. Nothing has to change in an app.

- An installed app finds out by itself: a server says so in its answers, from ten minutes after it started, when no older
  one runs beside it. The first call to a new server still asks, and the page remembers it for its next start.
- An older app calls a new server as before.
- After a rollback to a server without the option, a write may fail once. That server has nothing at such an address and
  runs nothing there. A page sends a read the usual way at once, but a write within 45 seconds of the last answer to an
  enclosed call fails as with an unreachable server, without having run. The next write goes the usual way.
- A redirect is told to the page, which follows it. A call that is moved to another host goes there without the caller's
  token.
- An app that another server hosts gets such a call opened by its host, before `admit`; the host's own setting counts. The
  call has one address there too: `GET /apps/shop/api/room/1` is asked for at `/apps/shop/api/_akan/call/GET/room/1`. A
  segment that `admit` takes stays in front of `/api`.
- Uploads, `DELETE`, a body over 64 KB, `keepalive` calls, headers of your own and reads with an `ETag` or a lifetime go
  the usual way, as do all calls of a page of the server's own origin and of a server.
- An installed app holds the code for it in its first script. Any other page loads it once its server has said so, and no
  call waits for that: a page that the server renders does not load it.

A built page also connects to its server while its scripts still load, which in WebKit saves the first call the time a
connection takes.

API-compatible: `ServerLimits`, which the framework alone constructs, has one static method more, `readText`.
