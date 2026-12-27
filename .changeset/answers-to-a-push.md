---
"akanjs": patch
"@akanjs/native": patch
---

The buttons of a push can be answered while the app is closed. Give a set of them a handler with `notificationService.useAnswers({ chat: async ({ userId, button, text }) => … })`, and a pressed button or a typed answer reaches it from the notification, on Android, on iPhones and in Chrome and Edge. The handler runs once for a push, however often the device tries, and stops being reached when the person signs out. An answer that cannot be delivered comes back as a notification that says "Not sent", with the text. A phone asks to be unlocked first, unless the button says `locked: true`, and a button with `opens: true` still opens the app.

API-compatible: `answers`, `locked` and `opens` are optional, and a set without a handler opens the app as before.
