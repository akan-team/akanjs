---
"akanjs": patch
---

A page of an app with `libs/shared` renews its session before its socket opens again. The server closes a socket at the
end of the token it was opened with, and `fetch.ws` asks `onCredentialExpired` for a new one first, but nobody answered:
in a tab the browser had slowed down, the socket came back signed out and its rooms were refused until the next refresh.
`Auth.TokenRefresh` answers it now for the user and the admin session.

`Auth.TokenRefresh` sets `onCredentialExpired` when it first mounts. An app with a handler of its own sets it after that,
and renews the sessions in it.
