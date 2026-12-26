---
"akanjs": patch
---

A button whose code comes late says when the server cannot be reached. An app that loads a piece by its own `import()` at a press, and catches nothing, did nothing at all while the server or the line was down: the button looked broken. The person now sees "Cannot reach the server. Check your connection and try again.", as they do when a page they press does not come. An app that catches the failure itself, or takes it in an `unhandledrejection` listener with `preventDefault()`, goes on as before, and so does a script of another site.

API-compatible: no name or option changed.
