---
"akanjs": patch
---

A call that a page makes to its own server names the caller the same way wherever the page is drawn

- With one process, a call a client component makes while the page is drawn on the server names the visitor by the address
  the server resolved, as a call of the page itself does.
- A page that an MCP client asks for by a prompt, or sees in a list, is run with that client's address, so `.with(Ip)`
  and a guard that reads the address name the client there.
- In an app that an Akan host serves, `.with(Ip)` and a guard name the caller for a socket's message too, where the
  address was `null`.
- A caller who has left keeps the address it came from: `.with(Ip)` and a guard that ask for it only then, for a request
  or for a socket's message, name it where it was `null`.
- What such a call says of its caller and its host is for the app's own server. Where an answer redirects to another
  server, the call goes on without it, and names the caller again only where it comes back. Another host name or port of
  your own counts as another server.
- To look at when you upgrade: a guard or an address list that let these calls through as `127.0.0.1` now sees the
  client's address, or `null` for a client who was gone before the server could read one.
