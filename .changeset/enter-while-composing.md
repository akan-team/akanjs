---
"akanjs": patch
---

The Enter that only finishes a Korean, Japanese or Chinese composition no longer calls `onPressEnter` of `Input`,
`Input.TextArea`, `Input.Password` and `Input.Number`. A chat box built on them sent its text at that key and again at
the next Enter. A `Select` search stays open on it, and the agent chat now recognises it in Safari too.
