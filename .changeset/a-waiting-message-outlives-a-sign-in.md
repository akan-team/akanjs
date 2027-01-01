---
"akanjs": patch
"use-agentic": patch
---

A message that waits behind a running answer of the in-page assistant is sent when its writer signs in. Signing in ends that answer and begins a new conversation, and the message went out in between: it was emptied with the old conversation, and the model was asked nothing.
