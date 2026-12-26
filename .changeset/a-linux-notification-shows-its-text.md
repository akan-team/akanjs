---
"@akanjs/native": patch
---

A notification of a desktop app on Linux shows `<`, `>` and `&` in its body as they were written. Most notification
servers read the body as markup, so `List<String>` was shown as `List`.
