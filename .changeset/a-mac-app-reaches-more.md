---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

More of a Mac app's plugins work, and a photo is saved on every desktop.

- `haptics`: `impact`, `notification` and `selection` play on a Force Touch trackpad. A trackpad has no `vibrate`.
- `contacts`: a Mac app that lists `contacts` in `native.permissions` reads the address book, after the system has asked
  once. An app without it carries no usage text and no entitlement for it.
- `external-view`: on macOS the app's own page got no answer to any native call once it had opened a view. It keeps
  working now, and `capture` answers there too, for a hidden view as well.
- `camera`: `saveToGallery` writes the photo into the Pictures folder on macOS, Windows and Linux, named after the app and
  the time. It was `UNSUPPORTED` there. A sandboxed Mac app needs the `com.apple.security.assets.pictures.read-write`
  entitlement for it.
- `share`: a Windows before Windows 11 22H2 opens no share sheet for an app, and the plugin says so at once with
  `UNSUPPORTED`. It said it could share, and then nothing happened for 30 seconds.
