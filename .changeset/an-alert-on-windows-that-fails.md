---
"@akanjs/native": patch
---

In a Windows app, `dialog.alert`, `confirm` and `actionSheet` no longer fail when Windows does not draw its own dialog,
which happens now and then on a busy machine: the app draws the same question itself, as it does for `prompt`. A dialog
whose call was cancelled just before its window appeared used to stay on the screen with nobody waiting for the answer;
now it goes.

API-compatible: no declaration changes.
