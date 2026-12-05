---
"akanjs": patch
---

fix(akanjs): hosted apps hold their trust boundary, their wake time and their pages under review

A review of the hosted app work, before its first release.

Trust boundary

- `x-forwarded-prefix` counts only over a unix socket or from a proxy `AKAN_TRUSTED_PROXIES` lists. A loopback or
  private peer no longer sets it: most proxies pass this header through, and it decides where a CSR document loads
  its scripts from and which MCP resource a token is checked against.
- A request path whose dot segments leave the host's path answers 404 before `admit` reads it.
- A cookie an app sets is scoped to the mount whatever `Path` attributes it carries, and a `__Host-` cookie, which a
  browser refuses below `/`, is kept as `__Secure-Host-…` and handed back to the app under its own name.
- A request for an app that cannot start answers a fixed message; the reason is logged once per start attempt.
- An app name is lowercase letters, digits, `-` and `_`. A tenant name is up to 64 letters, digits, `-` and `_`.

Lifecycle

- A queue job keeps its app up until it ends, and the SQLite queue names its next delayed or retried job as the
  time to start a stopped app.
- A stopping app that no longer answers keeps the wake time it last named, an app that exits is started again for
  that time, and a restarted host starts each app ahead of its wake time by what its last start took.
- A host that stops no longer waits for an app still starting, `idleMs` above a timer's range keeps the app up, and
  a request that arrives during the idle check keeps it too.

CSR pages

- A CSR-only server with `localePrefix: "as-needed"` no longer redirects its default locale's pages in a loop.
- A route with a dot in it (`/user/jane.doe`) answers the document to a caller that sends no `Sec-Fetch-Dest`.
- `/index.html` is no longer served as an immutable file, the mount rewrite leaves inline scripts byte for byte, and
  `setCsrHead` gives up after 3 seconds so a slow lookup cannot hold a page.
- `AKAN_SSR` and `AKAN_CSR` read `True`, `FALSE` and surrounding spaces.

Upgrade: none of this was in a release. An app served under a path by a reverse proxy other than an Akan host lists
that proxy in `AKAN_TRUSTED_PROXIES` for its prefix to count.
