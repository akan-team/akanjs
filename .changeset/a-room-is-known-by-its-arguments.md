---
"akanjs": patch
---

A pubsub room, and a `.live()` slice, now tells its arguments apart. The page filed a subscription under its arguments
joined as text, which went wrong in two ways:

- A room with a `Date` argument never told anything. The page and the server print a date differently, so the page found
  no subscription for what the server sent, and the room looked joined and stayed silent.
- Two rooms whose arguments join alike were one: any two objects, `["x,y"]` and `["x", "y"]`, or `("a-b", "c")` and
  `("a", "b-c")`. The second subscriber was handed the first room's events, and its own room was never joined.

A page now files each room under the id the server gives it. Nothing changes in how you subscribe or publish. While
two versions meet in a deploy, a new page tells dates, objects and lists apart on a 4.0.0 server too, and an open page
of an older version goes on as it did until it is reloaded. Such a page also keeps its live room when the deploy adds a
`.search()` argument to the slice.

API-compatible: a room given to `WsClient.subscribe` may name its `roomId`, and may go on without one.
