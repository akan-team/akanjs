---
"akanjs": patch
---

In an app, a tab its route keeps (`cache`) stays one page when the visitor goes back right after `setServerOrigin` opened
it anew. It was mounted twice, each with a state of its own.
