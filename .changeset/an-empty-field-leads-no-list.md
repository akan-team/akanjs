---
"akanjs": patch
---

On SQLite, a filter that asks for one value and for an empty field, as `q.all({ room: id }, q.empty("parent"))`, is
read through the index of the value. SQLite's own statistics take an empty field for as rare as any one value, so
where nearly every row leaves it empty, such a list, count, sum or update by query went through most of the table: a
page of 20 out of 40,000 rows took 12 ms where 0.04 ms is enough, and far longer with the file not yet in memory. The
server now counts how many rows leave an indexed field empty and keeps SQLite from looking for them by its index where
another one gives fewer rows. A condition that asks a value of the same field, as another side of a `q.any()` may, goes
on using it. An index on a field that is seldom empty is used as before, and so is one that holds the value and the
empty field together. A filter of more than 64 conditions is read as SQLite chooses.

A sorted page is an exception, as the oldest 20 rows of one customer that still wait. Where the index of the empty field
is in the order of the page, it may give the page at once, while the rows of the value that come first are all done. So
it stays in use, as in 4.0.3, where more than 1,000 rows of the value are filled, and where SQLite would read the whole
table in that order instead of the index of the value. Rows are counted for a value of average size. One that has many
more is read by its own rows: the oldest 20 that wait of a customer with 40,000 rows, half of them done, where the
average customer has 100, take 19 ms and took 0.3 ms in 4.0.3.

Every minute the server looks whether those empty rows are still there, and counts the table again where most of them
were filled or many more are empty, as in a queue whose `sentAt` is written when a row is done. Until that look, a list
of the few rows still waiting reads all rows of its other value: 23 ms for a value that 25,000 rows share.

A file that an earlier version counted opens as fast as before: the server starts with those figures, reads as 4.0.3
did, and counts the tables once more a minute later, in short reads that let requests through, and on one server where
several share the file. A table that is empty at that time keeps its figures and is counted once it holds a thousand
rows again. In local dev and signal tests, the `QueryPlan` warning now also names a filter that reads most
of a table by an empty field because the other field it asks for has no index.

API-compatible: a database owner may tell what it counted of an index, and a planner which indexes begin with an empty
field; both are optional.
