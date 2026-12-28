---
"akanjs": patch
---

Live updates come back with the renewed token. An app that holds its token in memory, such as a native app, could wake
after the token had ended: its socket opened with that token, the server refused every room, and `setJwt` with a new one
did not ask for them again, so the page heard nothing until its socket next dropped. On an open socket, `setJwt` with a
token now asks again for each room the server has not accepted. The page then gets what it missed, or `onResync` runs so
that it reads it. A room that is live is not asked for again, one refused for a limit keeps its own wait, and
`connect({ fresh: true })` after a renewal is no longer needed.

An app may renew its token each time a room is refused. A room that the new token does not open either is asked for after
a pause, which grows from a second to a minute until the room is accepted. A room that is asked for again takes no events
of the one it left, and `setJwt(null)` followed at once by a token no longer costs a page the rooms the server had yet to
answer for.

The same holds for a session only the server holds, in a cookie no script reads, when another tab renews it: a tab whose
rooms were refused connects again with the new cookie. Until now another tab could stay on its old cookie. A tab that
still had the token it was handed at sign-in even lost its live rooms at that moment, and now connects again too. A tab
whose rooms are all live keeps its socket.

API-compatible: the socket and the auth frames, which the framework alone reads, have one more optional field each.
