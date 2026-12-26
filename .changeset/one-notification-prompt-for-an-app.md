---
"@akanjs/native": patch
---

While a Mac asks whether an app may show notifications, every part of the app sees the same open question. An app with both
push and local notifications read "denied" from the one while the other's prompt was still on the screen, and could turn its
switch off before the person had answered.
