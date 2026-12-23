---
"akanjs": patch
---

The toast of a failed store action no longer shows the server's log words. An unexpected failure (`Internal Server
Error`) reads `base.error.requestFailed` and a guard's refusal (`Access denied by guard: Admin`) reads
`base.error.forbidden`, in the person's language. A message the app wrote itself is shown as before.

API-compatible: `base.error.requestFailed` and `base.error.forbidden` are new keys.
