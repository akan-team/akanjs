---
"akanjs": patch
---

Live updates come back by themselves once the server can answer again. A subscribe fails with a 5xx when a guard or a
query throws, for example while the database is away for a second. The room was then not asked for again, so the list
kept the rows it had and heard nothing new until the socket next dropped. It is now asked for again after 1, 2, 4 and up
to 60 seconds, until the server accepts it, and the page then reads what was written in between. Each pause is up to a
quarter longer, by a share that differs from page to page, so that not every page comes back in the same moment.

This holds for a live list and for a `pubsub` room of your own, whose `onResync` runs. The console and the socket's
`onError` hear of the first failure alone, not of each one that repeats it, and an `onError` that throws no longer leaves
the room silent. A room refused with a 4xx is still not asked for again by itself, and one refused with a 429 keeps the
wait the server names.
