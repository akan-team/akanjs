---
"@akanjs/native": patch
---

On Windows, one notification of `akanjs/client/native/local-notifications` that Windows refuses, because its text is too
long for example, no longer keeps the later ones from showing while the app is closed. Only the refused one is left out,
and the app's log names it.

API-compatible: no name or option changed.
