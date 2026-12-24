---
"akanjs": patch
---

An app's service that extends a library's, `serve(db, ({ service }) => ({}), ...postSrvs)`, now has the fields that the
library's class declares: `drafts = new Map()`, `flush = async () => {}` and `#count = 0` were typed as there and were
`undefined`, or threw on a private one, because only the library's methods were copied. Each instance gets its own. The
app's field or method of the same name still wins, and a library that two others extend is set up once.
