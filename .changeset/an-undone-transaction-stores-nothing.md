---
"akanjs": patch
---

A transaction that throws stores nothing of the work that was still running in it. When writes went side by side, as in `await Promise.all(orders.map((order) => order.save()))` inside `this.transaction(…)`, and one was refused, the transaction rolled back at once, but the saves that had not reached the database yet were then stored outside it: a refused action on 100 orders could leave up to 99 of them changed. Such a write is now refused with the error that undid the transaction, on SQLite and on Postgres. A task the function left running when it returned still goes on by itself after the commit, as before.

API-compatible: `TransactionContext` holds one more optional field, which a transaction sets itself.
