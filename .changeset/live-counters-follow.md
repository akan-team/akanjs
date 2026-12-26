---
"akanjs": patch
---

Every counter of a live list follows its events. An insight field such as
`doneCount: field(Int, { default: 0, accumulate: { done: true } })` kept its old value when somebody changed a row, so
"1 of 4 done" stayed wrong for everybody until the list was read again.

- After an event the page reads the insight alone, not the list, within seconds: one read for all the events of a burst,
  spread out where a hundred people or more watch the same list, and none while the tab is hidden.
- The last page number and `count` are set right with it, also when a row of another page leaves.
- A list whose insight has only `count`, and one loaded with `{ insight: false }`, read nothing more than before.
- The delayed reads of a live list and of its counters wait longer, up to a minute, while each is refused or fails, and
  after a server that took long to answer. A viewer whose access ended used to ask every few seconds in a busy room.
