---
"akanjs": patch
---

A client id that is a web address (an OAuth client metadata document) is fetched from the address that was checked. The
name was looked up once for the check and again by the fetch, so a name that answers differently the second time could
lead the server inside its own network. `RemoteFetch` now also goes by name when `HTTP_PROXY` or `HTTPS_PROXY` is set,
as the image optimizer does: there the proxy has to refuse private addresses.

`TrustedProxy.isPrivateAddress` also names `192.0.0.0/24` and `fec0::/10`. An app has nothing to do.
