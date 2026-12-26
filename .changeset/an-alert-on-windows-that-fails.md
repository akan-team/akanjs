---
"@akanjs/native": patch
---

In a Windows app, an alert, a question or a choice of `akanjs/client/native/dialog` no longer fails when Windows does not
draw its own dialog, which happens now and then on a busy machine: the app draws the same question itself. A dialog whose
call was cancelled just before its window appeared used to stay on the screen with nobody waiting for the answer; now it
goes.

API-compatible: no declaration changes.
