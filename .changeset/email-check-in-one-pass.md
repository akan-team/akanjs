---
"akanjs": patch
---

`validate.email` of the `util` library reads its text once. A long text that is almost an address took time by the square
of its length — half a second for 32 KB — wherever an app checks what a visitor typed. It accepts and refuses exactly
what it did. An app that keeps its own copy of the library takes the new `common/validate.ts`.
