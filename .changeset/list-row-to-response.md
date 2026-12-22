---
"akanjs": patch
---

A slice's list endpoint on SQLite is answered straight from its rows, without a document built for each. The bytes are the
same; in our measurement a request for 100 rows costs about half the CPU and one for 20 rows about 40% less.

It applies when the light model holds only primitives, dates, enums, maps and embedded scalars, no service or model
replaces `__list`, the endpoint declares no `cache`, and every middleware around it declares
`static readonly passesAnswer = true`, which says its handler returns `await next()` unread. Any other list is answered
from its documents, as before. A workspace with its own copy of `libs/shared` gains nothing until `AccountMiddleware`
there declares it too.

API-compatible: `passesAnswer`, `textReader` and `packExpr` are optional and `FieldPlan.generation` and `ServiceModel.listDocuments` are new, so a middleware, a store or a dialect written before them still satisfies its type.
