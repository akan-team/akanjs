---
"akanjs": patch
---

The image optimizer connects to the address it checked. It refused a remote host that resolves into the server's own
network, but the fetch then looked the name up again, so an app whose `remotePatterns` admit names it does not own (a
`*` or `**` host) could be led inside by a name that answers differently the second time. The certificate and the
`Host` header still go by the name, and a host with no IPv4 route is reached over IPv6. An app has nothing to do.

With `HTTP_PROXY` or `HTTPS_PROXY` set the fetch goes by name as before, because the proxy looks it up: there the proxy
has to refuse private addresses.
