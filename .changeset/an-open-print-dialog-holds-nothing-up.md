---
"@akanjs/native": patch
---

A desktop app on Linux goes on working while the print dialog of `print.open` is open. Until someone closed the dialog,
no other window of the app got an answer to anything it asked its native side.
