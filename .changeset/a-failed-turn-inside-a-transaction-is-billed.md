---
"akanjs": patch
---

An agent's turn that fails inside `this.transaction(…)` is billed. The usage hook of `AkanOption` ran before the error had undone the transaction, so a bill it stored at once was undone as well. The hook now runs once the caller has the answer or the error. While the transaction is open the bill is part of it, and the caller's next turn in it finds the bill; after that it is stored by itself. One that is at work while the transaction is undone is undone with it, and the log says so.
