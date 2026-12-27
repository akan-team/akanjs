---
"@akanjs/native": patch
---

In an Android app, `remove` and `clear` of `akanjs/client/native/secure-storage` hold on a phone whose storage is full.
They used to answer that all was well, and the value was back the next time the app started. A removal the phone cannot
carry out now fails with an error.

API-compatible: no name or option changed.
