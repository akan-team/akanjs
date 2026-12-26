---
"akanjs": patch
---

A sound the user started plays on when a phone app leaves the screen, with the controls of the lock screen. Name it in `akan.config.ts`: `native: { background: ["audio"] }`.

- **Android** silences an app that plays from the background without a service of its own, since Android 17 for every app. The shell now runs that service while an `<audio>` or `<video>` sounds, with a media notification: title, picture, play, pause, next, seek bar.
- **iOS** gets the audio background mode, beside the modes the app's own `ios.infoPlist` names.
- `navigator.mediaSession` works in the Android app as it does in a browser. Android's web view has none, so a page that filled it in failed there.
- An app that does not name it is built as before: no service, no permission, no mode.
- A release build prints what the App Store and Google Play ask of such an app.

On Android `background: ["audio"]` also lets media play without a tap first, as the next track of a list has to. `android: { autoplay: false }` keeps the tap.

API-compatible: `background` of `AkanNativeSettings` is optional and the type `NativeBackground` is new.
