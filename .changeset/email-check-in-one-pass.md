---
"akanjs": patch
---

`validate.email` of the `util` library reads its text once, so its time grows with the length of the text and nothing
else. It accepts and refuses exactly what it did. An app that keeps its own copy of the library takes the new
`common/validate.ts`.
