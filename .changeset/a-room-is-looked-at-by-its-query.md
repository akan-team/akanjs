---
"akanjs": patch
---

A live room is looked at again by its query too, not by its guards alone. When an open socket presents another token, or
an app calls `WsCredentialRevocation.recheckRooms`, the server runs the slice's guards and its `.with()` arguments and,
where those differ or `recheckRooms` asked for it, the slice's function. A room whose query is another by now is joined
anew by its page, which reads the list again. For most slices a renewed token of the same account builds no query, as the
times of the token itself (`iat`, `exp`, `nbf`, `jti`) are not compared. A slice with middlewares of its own, or one that
is handed the socket, builds its query at each renewal and compares it.

- The function of a live slice can run more than once for one subscribe, as its guards do. Let it read and decide, and
  write nothing. A query that holds the current time is another one each time it is built.
- The look at one room may take ten seconds, where it was waited for without end; eight rooms of a socket are looked at
  side by side. A room not judged by then, or whose look fails, is closed and joined anew by its page, a plain pubsub
  room too. The regular check of a socket keeps such a room instead.
- `recheckRooms` looks at 64 sockets of a server at a time.
- A page built before 4.0.1 does not join a closed room again by itself: it is told that the room was taken back.

API-compatible: `recheckSocket` and the check it runs take one more optional field, which the framework alone sets.
