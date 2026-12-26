---
"@akanjs/native": patch
---

A native plugin can hand its library three more calls from the system:

- `launched` runs when the app's process starts, before the page and also when only a notification or a job starts it. In Swift it is `static func launched()`. In Kotlin it is `fun launched(app: Application)` in the companion object, with `"launched": true` under `android` in `native-plugin.json`.
- `claimsLink` now exists on iOS too. It gets each link the app is opened with, and with `true` the page does not receive it as a deep link. On both phones it is now also asked about the link that started the app.
- `onActivityResult` gets the result of an Android screen that the library opened by itself. That result was lost before.
