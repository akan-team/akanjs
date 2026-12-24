---
"akanjs": patch
---

A Postgres connection that was dropped without a word, as by a firewall or NAT that forgot it, no longer keeps every
call waiting until the operating system gives up after many minutes.

- A connection that has rested for 30 seconds is asked whether it is still there before anything is sent on it. Without
  an answer within 3 seconds it and the others that rested are replaced, and the call goes over a new one. Nothing was
  sent, so writes are safe too.
- A connection that is lost while its answer is owed is told from a long statement by asking Postgres what its process
  does. If it rests twice, 5 seconds apart, the call answers 503 after about 10 seconds: `databaseUnreachable`, or
  `databaseUnanswered` for a write, which may be stored and is not sent again. Long statements and waits for a lock go on.

Neither needs a setting; `database.postgres.hangTimeoutMs: 0` turns the second one off along with the hang limit.
