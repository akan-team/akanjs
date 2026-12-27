---
"akanjs": patch
---

A loader declared with `byArrayField("tags")` is typed as it works: `load("poetry")` takes one tag and answers a document
that carries it. On `tags: string[]` the type asked for the whole list, so the right call needed a cast.

API-breaking: write `load("poetry")` where you wrote `load(["poetry"])` to please the type. A list of one was answered as
its element, and a longer one with `null`.
