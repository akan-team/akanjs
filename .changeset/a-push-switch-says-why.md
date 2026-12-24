---
"akanjs": patch
---

In `libs/shared` and `libs/util`, the push switch says why it could not be turned on: the page has to be opened from the
Home Screen (iPhone and iPad), the browser cannot receive push, the server has no Firebase settings, notifications are
blocked, the prompt was closed, or the registration failed. It used to jump back without a word. `usePushNotification()`
gives the reason through `enable()` and `getBlock()`; `register()` answers as before. A device is also registered right
after a sign-in that does not reload the page, and a guest's page asks the server nothing.
