---
"akanjs": patch
---

An app can have a person's live rooms checked again at once. A room was authorized when it was joined and again only when
the socket's credential changed, so someone removed from a team kept receiving its rooms until their token was renewed,
and for as long as the socket stayed open with a credential that never expires.

- `WsCredentialRevocation.recheckRooms({ "self.id": [userId] })` from `akanjs/server`, called after the write that takes
  the right away, runs the guards of every room that person joined again, on every server of the app. Refused rooms are
  dropped and the client hears `onRevoked`; the socket and its other rooms stay.
- Each key is a claim of the socket's token, and a dotted one reads a nested claim. `revoke` takes them too.
- A socket whose credential never expires, or that has none, has its rooms checked again every hour. A guard that fails
  there, rather than refuses, keeps the room.
- A subscribe still running its handler during such a check is checked too before it joins; it used to join on the
  answer its guards gave before.

API-compatible: `WebsocketAdaptor.publishRevocation` and the handler of `onRevocation` take an optional second argument,
`{ recheck }`. An adaptor that ignores it closes the sockets instead, whose clients reconnect and subscribe again.
