---
"akanjs": patch
---

In `libs/util`, a signal test no longer pushes to real devices. Mails, texts and webhooks were already held back in tests,
but `PushNotificationServer` sent through Firebase and Apple whenever the test env named their keys. It now reports every
device as sent and calls neither.
