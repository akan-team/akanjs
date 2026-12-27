---
"akanjs": patch
"@akanjs/devkit": patch
---

A filter written with a MongoDB operator, such as `{ "span.from": { $gte: day } }`, is refused and the message names the
one to use, `q.gte()`. On a field inside a value object it used to find no row, without a word.
