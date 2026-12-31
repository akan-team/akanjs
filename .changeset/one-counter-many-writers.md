---
"akanjs": patch
---

On Postgres, an update of many rows by one filter no longer waits a second or more for another one over the same rows. The unread counter of a chat room (`updateMany` with `inc(1)`), a `set` over a filter and a removal over a filter took their rows in the order they lay in the table, so two at once held a row each and waited for the other's until Postgres ended one of them. Six people who wrote the same counter ten times each took over a minute; in a room of fifty, messages were refused. Such writes now take their rows in the order of their ids and wait in line.
