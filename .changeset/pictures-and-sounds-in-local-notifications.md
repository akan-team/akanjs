---
"akanjs": patch
"@akanjs/native": patch
---

A notification of `localNotifications` takes a picture and the app's own sound, by the names a push has them under:

- `image`: a `Blob` or a file the app holds, such as one of `filePicker` or `camera`, or `imageUrl`: a path of the app or
  an address the page may `fetch`. It is read as you call `schedule`, so the notification shows it offline too. iPhone,
  Android, macOS, Windows, Linux, Chrome and Edge show it. One that cannot be read is left out, and the console says why.
- `sound`: one of `native.sounds`, without its `.wav`. A desktop build now carries those files as well. Windows and
  browsers play their own sound.

A `cancel` right after a `schedule` that was not awaited now always comes after it. On iPhone and desktops it could be
first, and the notification came all the same.

`localNotifications.isSupported` also answers for `"buttons"`, `"group"`, `"image"` and `"sound"`. Where a system does not
show one, the notification comes without it.

This reaches people with the next store build or installer. An app installed before it shows such a notification without the
picture and with the usual sound.

API-compatible: every new value is optional, and a notification without them stays as it was.
