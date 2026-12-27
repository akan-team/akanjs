---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

An app on Linux talks to Bluetooth LE devices as one on a phone or a Mac does, with the same functions, states and error
codes: `scanDevices` and `connectDevice` from `akanjs/client/native/bluetooth`, once `native.permissions` names
`"bluetooth"`. It uses BlueZ, which most desktops have, and nothing new is installed with the app.

- Linux asks nobody. `bluetooth.getState()` says `unsupported` on a computer without BlueZ or an adapter.
- `bond: true` pairs the device first, as on Android. The desktop shows its own window for it.
- An app that quits ends its connections, and leaves those that were there before it.

On every desktop, `onError` of `scanDevices` now hears that the system refused to scan, which left the list empty before.

It is a preview: no real computer has tried it with a device yet. An app without the permission is built as before.
