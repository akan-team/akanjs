---
"akanjs": patch
---

When a server ends, the subscriptions of one account or address move to the ones that are left. Past
`roomsPerCaller` there (2,000 in one server) they were refused with `liveRoomLimit` and never asked for again, so those
lists stopped updating until a reload; an office behind one address met this first. A subscription that was live is now
taken back up to twice the limit, and past that it is asked for again every 5 to 60 seconds until there is room, and
then reads what it missed. A new subscription is refused as before.

API-compatible: a subscribe frame may carry `rejoin`; a client that sends none is served as before.
