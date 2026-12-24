---
"akanjs": patch
"@akanjs/native": patch
---

Android apps follow a push once, and what does not fit in memory fails its own call.

- An app that Android ended in the background, and that was opened again from Recents or the launcher, followed the push
  that had started it a second time and left the screen it would have come back to. It follows a tap once now.
- A push token that Firebase renewed while no page was open reaches the first page that listens to `token`, also when the
  app was closed in between. It was dropped.
- A file, an HTTP answer, a photo or a query's rows too large for the app's memory rejects with `INTERNAL`, where it
  closed the app. `http` stops reading an answer that is larger than a third of that memory.
- `isSupported()` is false for what a phone never does: `app.exit` and `app.minimize` on iOS, `widget.requestPin` on iOS,
  `widget.setControl` on Android, and a plugin that needs a newer Android than the phone has (`sqlite` before Android 15).
  The calls still reject with `UNSUPPORTED`. A plugin of your own says the same with `unsupported` in its `ios` or
  `android` entry. The native API stays the same, so installed apps go on taking web updates.
- The camera's permission type lists `"prompt-with-rationale"`, which Android answers after one refusal, in the `camera`
  plugin and in `useCamera()`.
- The `filesystem` plugin says where `data` is backed up: on iOS and macOS, not by Android's backup.

These change the iOS and Android shells, so they reach phones with the next store build.

API-breaking: add `"prompt-with-rationale"` where code keeps the camera's permission in a type of its own or switches over every value of it.
