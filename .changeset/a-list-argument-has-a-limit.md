---
"akanjs": patch
---

A list argument takes at most 10,000 items. A request could carry hundreds of thousands of ids under the body limit, and
each was parsed and handed to one query. A longer list is now refused before any item is parsed, with a 400 whose
`error` is `base.error.tooManyItems` and whose `data` holds the argument's `name` and `max`; an agent's call gets the
same in words. Items of nested lists count together, the inner lists among them.

An argument that takes more names it, and one that should take less can too:
`.body("points", [Int], { maxItems: 50_000 })`, or `Infinity` for no limit but the body's. A named limit is published as
`maxItems` in the OpenAPI, MCP and signal documents. Lists inside a model or an `Any` argument are bounded by the
field's own `maxlength` and by the body limit, as before.

API-breaking: give an argument that takes more than 10,000 items its own `maxItems`; code that switches over every
`SignalDeclarationErrorCode` gains `invalidArgOption`.
