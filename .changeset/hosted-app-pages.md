---
"akanjs": minor
---

feat(akanjs): a hosted app's screens run under its mount

A hosted app answered its API under `/apps/<name>` but its screens assumed the origin's root: the document loaded its
files from `/`, the router read the mount as a route, and API calls went to another host. Now an app started with
`AKAN_SSR=false AKAN_CSR=true` serves its CSR document under the mount and runs there, in a tab or in an iframe of
the host's page.

- The server writes the mount into the document's `<base>` for a request a trusted hop forwarded
  (`x-forwarded-prefix`), so the bundle's files and the stylesheet's `url()`s load from below it.
- The client reads the mount off that tag (`getMountPath()` in `akanjs/base`): the router sees `/en/list` while the
  browser shows `/apps/ticket/en/list`, and every push, replace and redirect keeps the mount.
- API calls and sockets go to the page's own origin below the mount, whatever server URL the build pinned.
  `resolveServerUrl`, which `Image` uses, puts bundled and stored files below it too, and so do dictionary files.
- A redirect the app answers with its public host in it is moved under the mount, as a path redirect already was.
- The gateway drops an `x-forwarded-prefix` a caller sent itself; only one that came over a unix socket, or from a
  listed proxy with `AKAN_PREFIX_ADOPT=trusted-proxies`, is handed on, and a host inside a mount adds its own path
  to it.

A root URL written by hand (`<img src="/logo.png">`, `fetch("/api/...")`) is not moved, and pages rendered on the
server are not served under a mount.

Upgrade: no step is needed. A reverse proxy that strips a path and sends `x-forwarded-prefix` gets the CSR document
for that path once it is listed in `AKAN_TRUSTED_PROXIES` and `AKAN_PREFIX_ADOPT=trusted-proxies` is set; one that
sends the header without stripping should stop sending it.
