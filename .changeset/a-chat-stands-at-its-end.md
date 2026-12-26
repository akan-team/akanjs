---
"akanjs": patch
---

A chat opened on a kept conversation stands at its end also when the app's `AgentSteps` is loaded late, with `lazy()` from
`akanjs/webkit`. It stood where the end was before the answers were drawn.
