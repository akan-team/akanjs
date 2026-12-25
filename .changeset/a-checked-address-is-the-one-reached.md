---
"akanjs": patch
---

A client id that is a web address (an OAuth client metadata document) is fetched from the very address that was
checked. With `HTTP_PROXY` or `HTTPS_PROXY` set, `RemoteFetch` goes by name, as the image optimizer does: there the
proxy has to refuse private addresses.

`TrustedProxy.isPrivateAddress` also names `192.0.0.0/24` and `fec0::/10`. An app has nothing to do.
