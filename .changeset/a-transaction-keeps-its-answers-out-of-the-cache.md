---
"akanjs": patch
---

An endpoint with `cache` that an agent's tool calls inside `this.transaction(…)` runs uncached. Its answer was kept for every caller, so rows of a transaction that was then undone were shown until the entry ran out.
