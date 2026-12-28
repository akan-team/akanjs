---
"akanjs": patch
---

Live updates come back with the renewed token. An app that holds its token in memory, such as a native app, could wake
after the token had ended: its socket opened with that token, the server refused every room, and `setJwt` with a new one
did not ask for them again, so the page heard nothing until its socket next dropped. On an open socket, `setJwt` with a
token now asks again for each room the server has not accepted, and `onResync` runs once it is accepted, so the page
reads what it missed. A room that is live is not asked for again, one refused for a limit keeps its own wait, and
`connect({ fresh: true })` after a renewal is no longer needed.

The same holds for a session only the server holds, in a cookie no script reads, when another tab renews it: the socket
of every tab connects again with the new cookie. Until now only the tab that renewed it did. A tab that still had the
token it was handed at sign-in even lost its live rooms at that moment.
