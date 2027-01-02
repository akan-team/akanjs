---
"akanjs": patch
---

A job that failed and will be tried again says so in the log. Until now only its last failure was logged: a mail service that refused every second call through a whole night left no line, as long as each job got through on a later try. The first such run of a minute is now a `warn` for each `process`, on SQLite and on Redis: `Job sendInvoice/<id> failed in run 1 of 5 and runs again: <message>`. A job that fails for good is an `error` with its stack, as before.
