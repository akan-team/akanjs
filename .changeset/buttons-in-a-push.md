---
"akanjs": patch
"@akanjs/native": patch
---

A push notification can carry buttons, and one of them can take typed text. Name them in a plain object, hand it to `usePushNotification({ buttons })` or `push.register({ buttons })`, and name a set in `notificationService.push()`. A pressed button opens the app, and the `action` event says which button it was and what was typed. An installed app from before this, and a browser that draws no buttons, go on getting the same push without them.

API-compatible: `push.register()` works without arguments as before, and every new field is optional.
