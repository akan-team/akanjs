---
"akanjs": patch
---

fix(akanjs): a call made while rendering tells the server which host and scheme the person opened

A `fetch.*` call made during SSR reaches the app from its own address, carrying the visitor's token and `x-real-ip`
but not the address they opened. A server that serves one tenant per subdomain could not tell which tenant the
render was for. The call now also sends `x-forwarded-host` and `x-forwarded-proto`.

The host is the page request's forwarded host, which the router keeps only when a trusted hop sent it, or else its
`Host`. A call to another origin and a `forwardVisitor: false` call send neither, as with `x-real-ip`.

Upgrade: no step is needed.
