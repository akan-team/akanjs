---
"akanjs": minor
---

fix(akanjs): hosted apps hold their trust boundary, their wake time and their pages under review

A review of the hosted app work, before its first release.

Trust boundary

- `x-forwarded-prefix` counts only over a unix socket, which is how a host reaches its apps, or from a proxy
  `AKAN_TRUSTED_PROXIES` lists once `AKAN_PREFIX_ADOPT=trusted-proxies` says that proxy writes the header. Most
  proxies pass it through as the caller sent it, and it decides where a CSR document loads its scripts from and
  which MCP resource a token is checked against.
- A request path whose dot segments leave the host's path answers 404 before `admit` reads it.
- A cookie an app sets is scoped to the mount whatever `Path` attributes it carries. A `__Host-` cookie, which a
  browser stores only at `/`, stays a `__Host-` cookie under a name that holds the mount, and is handed to that app
  alone under its own name.
- Two tenants can no longer share a socket: the id in an app's socket and wake file names is 80 bits of its mount
  and tenant.
- A request for an app that cannot start answers a fixed message; the reason is logged once per start attempt.
- An app name is lowercase letters, digits, `-` and `_`. A tenant name is up to 64 letters, digits, `-` and `_`.

Lifecycle

- A queue job keeps its app up until it ends, and the SQLite queue names its next delayed or retried job, or the
  end of a lease a dead process left, as the time to start a stopped app.
- `ServerHold.acquire` and `ServerHold.during` take `{ stopWaits: false }` for work its owner ends at a stop itself.
  A queue job is held that way: it keeps an idle app up, and a stopping server does not wait on a worker that
  would take the next job of a backlog.
- The wake time an app names is recorded while it runs, and asked for again after its requests end, so a host that
  is killed, or an app that exits on its own, is still started for work it took on meanwhile. An app that exits
  after that time is started once more to name its next, each exit in a row waiting twice as long, and a restarted
  host starts each app ahead of its wake time by what its last start took.
- A host that stops no longer waits for an app still starting, `idleMs` above a timer's range keeps the app up, and
  a request that arrives during the idle check keeps it too.

CSR pages

- A CSR-only server with `localePrefix: "as-needed"` no longer redirects its default locale's pages in a loop.
- A route with a dot in it (`/en/user/jane.doe`) answers the document to a caller that sends no `Sec-Fetch-Dest`;
  a missing file outside a locale (`/missing.js`, `/.env`) still answers 404.
- `/index.html` is no longer served as an immutable file, the mount rewrite leaves inline scripts byte for byte,
  `setCsrHead` gives up after 3 seconds so a slow lookup cannot hold a page, and `?csr=true` on a CSR-only server
  gets the head the app names like any other page.
- A font with `optimize: false` loads from below the mount.
- `AKAN_SSR` and `AKAN_CSR` read `True`, `FALSE` and surrounding spaces.

Upgrade: no step is needed; none of this was in a release, and `ServerHold`'s new option defaults to what it did.
An app served under a path by a reverse proxy other than an Akan host lists that proxy in `AKAN_TRUSTED_PROXIES`
and sets `AKAN_PREFIX_ADOPT=trusted-proxies` for its prefix to count; the proxy must overwrite or strip
`x-forwarded-prefix`.
