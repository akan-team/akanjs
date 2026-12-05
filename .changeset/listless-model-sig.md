---
"akanjs": patch
---

fix(akanjs): a model whose slice declares no list gets its `sig` entry, so its store loads

A model with no slices serialized without a `slice` map. The client read that as "not a model", so it skipped the
model's `sig` entry and its generated endpoints. `store(sig.<model>)` then threw at module load, and every page
answered 500. `akan verify` and `akan test` both passed, and the type of `sig.<model>` claimed the entry existed.
A model's signal now always carries its `slice` map, empty if need be.

Upgrade: no step is needed. A store declared by name (`store("<model>", …)`) to work around this can go back to
`store(sig.<model>, …)`.
