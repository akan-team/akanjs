---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

`native.android.targetSdk: 37` builds an Android app that follows Android 17's rules, to try them before Google Play asks
for them. The default stays 36, and an app that does not set it is built as before.

- Leave it at 36 when a page calls a server on the local network, such as a printer or a machine in the shop. At 37
  Android blocks that until the person allows it, and nothing asks for that permission yet. The emulator's `10.0.2.2`
  is blocked too: run `adb reverse` for the port and call `127.0.0.1`.
- Leave it at 36 too when the app reads all contacts. From January 27, 2027 Google Play lets an app at 37 or later keep
  `READ_CONTACTS` only where Android's own picker, which hands over several contacts at once, is not enough, and only
  with a declaration in Play Console.

API-compatible: `targetSdk` of `native.android` is new and optional.
