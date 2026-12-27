---
"akanjs": patch
---

While a deploy goes round, servers of two versions now answer each other's pages. A page of one asked a server of the
other for its scripts, styles, fonts or texts, and got a 404: it loaded itself again, or stood without its styles. Each
server now puts the files its build made for browsers into the cache the servers share, before it takes requests, and
gives out from there what its own build lacks, with the same headers. A balancer may hand each request to any of them.

- It takes the same `JWT_SECRET` on every server: each entry is signed with a key made from it, and one that fails the
  check is a 404 and a line in the log.
- The files stay for a day after the last server of their version has stopped, for five versions and 32 MB at most. An
  app's own come to about 1 MB for a version.
- A cache that is slow or away does not hold up a start, and what it has let go is a 404 as before.
- `AKAN_CLIENT_FILES_SHARED=false` turns it off.

Both versions have to know it, so going from 4.0.2 to this one still needs a balancer that keeps a visitor on one
server, as the chart's Ingress does with a cookie.

API-compatible: no name or option changed.
