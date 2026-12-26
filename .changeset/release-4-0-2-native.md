---
"@akanjs/native": patch
---

These reach people with the next store build or installer, not with a web update.

- An update that was closed or ended in its first moments is tried again, up to three starts, before the app gives it up for good.
- A desktop app updates itself whatever alphabet the names of its files are written in. On Windows, an app installed before this version whose files have such names still fails the first update on a PC set to another language: publish one release without them first.
- An Android app gets every part of the libraries its plugins bring: the files under `assets/`, the plain files inside a JAR, and components your app and a library both declare, written once. A build stops, and says why, where the app would fail later. A release build follows a change of `android.proguard`.
- The SHA-256 of every pinned Android library is checked each time it is used, not only when it is downloaded.
- A plugin can name outside libraries under `android.maven`, `ios.swiftPackages` and `ios.xcframeworks`, and one behind a login with `AKAN_NATIVE_LOGIN_<HOST>`. It can hand its library three more calls from the system: `launched`, `claimsLink` on iOS too, and `onActivityResult`.
- A method listed under `"optional"` in `native-plugin.json` does not cut installed apps off from web updates.
- The `sqlite` plugin works on Android 10 to 14, over the phone's own SQLite. On every Android, a query that finds no rows answers with its columns, and a comment before a `PRAGMA` no longer hides it.
- On Linux, a page can use the camera and the microphone with WebKitGTK 2.44 too, share the screen through the desktop's own dialog, and read the location. A muted `<video>` shows the camera with WebKitGTK 2.54. With 2.52, a camera that gives uncompressed pictures shows nothing, and `play()` never ends: set a time limit on it.
- On macOS, `print()` in a frame inside the page opens the print sheet with that frame alone, text or a link dragged onto a window no longer ends the app, and `setDecorations(false)` no longer ends it for a window created with `activates: false`.
- On Windows, a frameless window keeps its minimum size, and one that goes full screen while maximized leaves no gap.
- `releaseFile` on a desktop deletes a copy the app made for the page. A person's own file is never deleted.
- The iOS shell reads no clock that needs an entry in the app's privacy manifest.
- The desktop shell builds with `tao` 0.37.3 and `objc2` 0.6.5.
