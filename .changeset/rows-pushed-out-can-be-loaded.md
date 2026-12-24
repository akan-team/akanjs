---
"akanjs": patch
---

A live list that opened with fewer rows than its page keeps a way to the rows that new ones push out. `hasMoreOf<Model>`
stayed `false`, so once a chat opened with 38 of 40 lines had taken three more, its first line was nowhere to be reached.
It turns `true` as soon as a row leaves the page or lands past it.
