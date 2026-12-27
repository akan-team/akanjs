---
"akanjs": patch
---

While a navigation guard waits for its answer, say behind a "Leave without saving?" dialog, a page that writes its own
address with `shallow` no longer makes the app forget where the visitor wanted to go. The address is written if they stay.
