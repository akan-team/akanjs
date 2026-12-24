---
"akanjs": patch
---

An in-page agent's conversation is written when its page is left, not only 300 ms after the last change. Reloading or
closing a page right after an answer lost that answer, and leaving during a steady one lost the question with it.

- A turn that ends is written at once, and so is whatever still waits when the page is hidden or left, or when a native
  shell goes to the background. This holds for `persist` and for an `Agent.History` of your own. A `save` that needs the
  network can still be cut off by a page that is left.
- `PageLeave.on(write)`, from `akanjs/store`, tells any part of a page the same. Form drafts, which already wrote on
  leaving, now use it too.
- `use-agentic`: `AgentSessionOptions.onLeave` lets a host say itself when its page is left.

API-compatible: `PageLeave` is new, and `AgentSessionOptions` gains the optional `onLeave`.
