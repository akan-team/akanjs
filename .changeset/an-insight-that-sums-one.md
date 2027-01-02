---
"akanjs": patch
---

An insight field declared with `accumulate: { $sum: 1, status: "active" }` counts the active rows. The condition was dropped without a word, so the field gave the number of every row. `accumulate: { status: "active" }` is the shorter way to ask the same and was right before.
