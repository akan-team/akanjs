---
"akanjs": patch
---

An app whose Postgres, Redis or disk goes away for a while comes out of it better:

- A job that has not begun waits until Postgres is back. It was started all the same and failed, and one with a single
  attempt was lost for good: 63 of 119 in a trial of 15 seconds. A job that is running as Postgres goes still fails, and
  is run again by its `attempts`.
- A mutation sent under an `Idempotency-Key` whose answer could not be kept, for Redis went away while its handler ran,
  keeps it once Redis is back, and a repeat sent then is not run again. One sent while Redis is away still runs without
  its claim, as before.
- A write that first waited for another process's lock and then met a full disk answers 503 `databaseUnwritable`. It
  answered 500.
- The log says once that Postgres cannot be reached and once that it is back, after how long. A call, a page or a
  schedule that is refused meanwhile is one line without a stack: the same trial logged 3,746 lines and logs 401.

API-compatible: `PostgresPool` gains two members, by which a job learns whether Postgres is there.
