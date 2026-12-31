---
"akanjs": patch
---

A transaction that throws stores nothing of the work that was still running in it. When writes went side by side, as in `await Promise.all(orders.map((order) => order.save()))` inside `this.transaction(…)`, and one was refused, the transaction rolled back at once, but the saves that had not reached the database yet were then stored outside it: a refused action on 100 orders could leave up to 99 of them changed. Such a write is now refused with `transactionUndone`, which names the error that undid the transaction, on SQLite and on Postgres.

The same holds for a save that nobody awaits, or that a timer makes later, when the transaction it was started in has thrown: it was stored alone, and is now refused. It cannot be told from a save the transaction still works on. The log says so, and the process goes on. Store the record of a failure where the transaction's error is caught. A task the function left running when it returned still goes on by itself after the commit, as before.

A job never runs in the transaction, or in the request, that queued it. On the default queue it did when its worker was idle. Nor does a cron, an interval or a timeout run in the one that registered it.

API-compatible: `TransactionContext` holds one more optional field, which a transaction sets itself.
