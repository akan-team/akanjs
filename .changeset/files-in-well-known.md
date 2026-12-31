---
"akanjs": patch
---

A file in `public/.well-known/` is served, as every other file under `public/` is. `/.well-known/security.txt`, the file a payment provider asks for to prove a domain, or an `assetlinks.json` you wrote yourself answered `404 Not Found` in development and in production, whatever lay in the folder. What the app answers itself at such an address still goes first: the two files it writes for the `domains` of `deepLinks`, and an endpoint with a `path` there. An address nobody has a file for is a plain 404, as before.
