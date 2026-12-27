---
"akanjs": patch
---

`background.run("schedule", "readAhaed")`, a name the app's `background.ts` does not have, is refused with `NOT_FOUND`, the
name and the schedules there are. It answered `failed`, as a handler that threw does, and did not say why. The refusal
comes from the shell, so an app needs a new build for it.
