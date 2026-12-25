---
"akanjs": patch
---

An `InsightQuery`, the SQL you write yourself, runs in a small process of its own on SQLite, and is stopped at
`timeoutMs`. Before, it ran on the thread that answers every request, so a heavy one held all of them, one without an
end held them until the server was killed, and the time limit could not fire.

- A query past its limit now ends in `insightTimeout` (504) at that limit, where it used to answer late.
- What SQLite refuses about the statement is an `invalidInsightQuery` (400) that says why, where it was a plain 500.
- Two queries run at once in one server. A third waits, and its waiting counts toward its limit.
- With a `journalMode` other than the default `WAL`, SQLite lets no write commit while a query reads. There one query
  runs at a time and ends after four fifths of `busyTimeoutMs` at the latest, 4 seconds by default, so a write waits for
  it and is not refused.
- Each query takes about 20 ms more and some 17 MB while it runs. A process that cannot start answers
  `insightUnavailable`.
