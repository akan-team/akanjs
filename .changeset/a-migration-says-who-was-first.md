---
"akanjs": patch
---

On Postgres, `ops migrate apply` says what to do when the app wrote to a row before the migration reached it. It ended with
Postgres's own `could not serialize access due to concurrent update`.

- Nothing is changed, as before: the run is one transaction over the data as it was when it began.
- The message names both ways on: apply it while nothing writes to the table, or declare `.config({ transaction: false })`
  to commit batch by batch.
