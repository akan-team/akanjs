---
"akanjs": patch
---

A list that updates live catches up after the connection was lost, in three cases where it stood still:

- A phone that slept or changed networks came back to a socket that looked open and delivered nothing, for up to three
  minutes and another one in Chrome to close it. Back in view or back online, the client now asks the server at once
  and opens a new socket when no answer comes within five seconds.
- After a reconnect the list is read again. When the server failed that one read, as one that has just restarted may,
  the missed changes never arrived. It is now asked again for up to 30 seconds, and a list that still could not be read
  is read when it is next shown.
- A listener of a live room that throws no longer keeps the event, or that second read, from the room's other listeners.
