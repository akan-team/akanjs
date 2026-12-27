---
"@akanjs/native": patch
---

These reach people with the next store build or installer, not with a web update.

- New for phones: work with the screen off (sound, transfers, recordings, tracks, places, schedules and `background.ts`), shares and files from other apps, shortcuts on the icon, buttons and answers in notifications, guarded secrets, printing, and Bluetooth, NFC and health data as previews. A Bluetooth device can be kept while the phone is in a pocket.
- New for desktops: pushes from your own server, Bluetooth as a preview, shares and guarded secrets on the Mac, files that open with the app, PDFs and raw bytes for a printer.
- An app gets the native code only of what its config names.
- A global shortcut holds `CmdOrCtrl`, `Cmd`, `Ctrl` or `Alt`, or is a function key from `F1` to `F20`. Any other answers `INVALID_ARGS`.
- On Windows, a click on a notification opens the app after it quit, and a local notification shows while the app is closed. A text over what Windows takes is cut to fit, characters that are no text are left out, and one refused notification keeps no other from showing.
- A Windows or Linux app whose new version no longer has `local-notifications` shows none of its reminders any more.
- On Linux, a notification shows `<`, `>` and `&` in its body as they were written.
- On macOS, `geolocation`, `haptics` and `contacts` work, a hidden external view answers `capture`, and the app's own page keeps its native calls once it has opened one. While the system asks about notifications, no part of the app reads "denied".
- `camera.saveToGallery` writes the photo into the Pictures folder on every desktop. `share` says `UNSUPPORTED` at once on a Windows before Windows 11 22H2.
- A dialog on Windows is drawn by the app where Windows fails to, and one whose call was cancelled goes.
- On Linux, a page that shows the camera no longer freezes now and then as it loads again. In your own code call `stop()` on the tracks before you clear the video's `srcObject`.
- An open print dialog on Linux holds no other window up. On macOS and Linux it closes when its call is taken back.
- In an Android app, `remove` and `clear` of `secure-storage` hold on a phone whose storage is full, or fail with an error.
- A link or a file brings a desktop app's window to the front when it was hidden or minimized.
- An app saves into the file its user opened or picked, with `documents`. An app installed before this answers `false` to `documents.isSupported("save")`.
- A push shows its picture on an iPhone once the app has an App ID and a profile for `<appId>.notifications`. Without them the build warns and goes on. Pushes and reminders play a sound of `native.sounds`.
- On iOS 26, the photo picker of `camera`, the share sheet and the screens of `filePicker` wait for a screen that is still opening. They failed with `INTERNAL`, and the choice reached nobody.
- `background.run` of the plugin takes a kind and an event, as the one of `akanjs/client` does, and is refused with `NOT_FOUND` for a schedule that `background.ts` does not have.
