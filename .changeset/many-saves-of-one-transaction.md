---
"akanjs": patch
---

Many saves asked at once in one transaction on Postgres go out together, however many they are. `await Promise.all(orders.map((order) => order.save()))` inside `this.transaction(…)` was quick for 100 orders and slow for 500: past 100 statements the driver sent one, waited for its answer and only then sent the next. Now 5,000 saves take about 1.2 s where they took 8 to 12 s, measured on a Postgres 0.6 ms away. The order of the writes, and of what live lists hear, stays as it was.

API-compatible: `TransactionContext` holds one more optional field, which a transaction sets itself.
