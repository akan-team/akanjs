---
"akanjs": patch
---

A filter that gives an array field a whole list, `{ tags: ["t3", "all"] }` or `q.eq([...])` / `q.ne([...])`, answers on
SQLite as on Postgres: the rows whose list is exactly that, in that order. SQLite failed the call with a raw driver error,
or found nothing for a list of one value or none. Live lists compare the same way.

`q.has(["t3", "all"])` finds the lists that hold each of the values on both databases. A list given to a field that holds
a single value is refused with a message that names `q.oneOf()`.

One value beside `q.eq` / `q.ne` still compares the whole list: `{ tags: "t3" }` finds the rows that hold it, while
`{ tags: q.eq("t3") }` finds none and `{ tags: q.ne("t3") }` finds all. Write `q.not({ tags: "t3" })` for the rows without.
