---
"akanjs": patch
"@akanjs/devkit": patch
---

A model counts its rows group by group in one statement, and reads the newest row of each group, on SQLite and Postgres alike.

- `this.Task.group(query, { by: ["status"], sum: ["hours"], max: ["updatedAt"] })` answers `{ key, count, sum, min, max }` for each status that holds a live row. `day: { of: "createdAt", utcOffset: 540 }` groups by calendar day.
- `this.Room.latestPer(query, { by: "owner" })` answers the newest document of each owner. With an index on the field and then the date, it reads one row per value.

They replace a `count` per value, a `findOne` per value, and reading every row to count it in JavaScript.

API-compatible: `Mdl.group` and `Mdl.latestPer` are new, and `DocumentStore.group`, `DocumentStore.latestPer` and `SqlDialect.numberOf` are optional.
