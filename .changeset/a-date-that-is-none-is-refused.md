---
"akanjs": patch
---

A value that is no date is refused where a date belongs, and the error names the place: `base.error.invalidField` with
`field: "spans.2.from"`. An update by query stored what it was given there, a text, a list or an object, and what a
save hook set there was stored as well; `true` was stored as the first millisecond of 1970; and a broken date inside
an object was refused by the name of the whole field. It is the same now in `create`, `save`, an update by query with
each of its operators, an upsert and `bulkWrite`. A text that names a date is stored as that date by each of them: an
update by query kept the text, which a filter by date misjudged. An upsert that stores a new row no longer takes two
different `Date`s for the same one in `addToSet` and `pull`.

A required date left out of a value object is stored as before, as the last millisecond of 1969 (`-1`), and the log
names it once for each field: `visit.spans.1.from is a required date, and a write gave none`. A later version refuses
such a write, as it refuses a record without its own required date. A row stored so earlier reads and saves as before,
without a line in the log. To look for such rows, filter by the date they read as, `{ "span.from": dayjs(-1) }`; no
filter looks into a list of objects, so read those rows and compare each date in the list with `-1`.

API-breaking: give a date field a date, its milliseconds or a text that names it; an update by query that gives it
something else fails now with a 400.
