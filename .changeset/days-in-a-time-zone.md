---
"akanjs": patch
"@akanjs/devkit": patch
---

Days, weeks, months and years can be cut by the clocks of a place, on the days those clocks move too.

- `TimeZone.of("America/New_York").range("month", "2026-03")` of `akanjs/base` answers `{ from, to }`: 743 hours, as the clocks go forward in that month. `to` is the first moment after it, for `q.gte(from)` and `q.lt(to)`. `dayOf(at)` answers the day a moment falls on there.
- `group(query, { day: { of: "createdAt", timeZone: "America/New_York" } })` groups by that zone's days, with the same answer on SQLite and Postgres and whatever zone the server runs in. `utcOffset` works as before, for a calendar that keeps one offset all year. Two queries for the two halves of a year can become one.

A zone name nobody knows throws `unknownTimeZone`, here and in `cron(expression, { timeZone })`, where the message names
the job.

API-compatible: `TimeZone` and `TimeZoneError` are new, and `GroupDay.timeZone` is optional.
