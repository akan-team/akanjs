---
"akanjs": patch
---

The image optimizer connects to the very address it checked. The certificate and the `Host` header still go by the
name, and a host with no IPv4 route is reached over IPv6. An app has nothing to do.

With `HTTP_PROXY` or `HTTPS_PROXY` set the fetch goes by name as before, because the proxy looks it up: there the
proxy has to refuse private addresses.
