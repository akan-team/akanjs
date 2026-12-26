---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

An app on macOS talks to Bluetooth LE devices as one on a phone does, with the same functions, states and error codes:
`scanDevices` and `connectDevice` from `akanjs/client/native/bluetooth`, once `native.permissions` names `"bluetooth"`.

- The first scan or connect asks the user. `bluetooth.getState()` says `prompt` before that and `denied` after a refusal.
- Each window has its own scan and connections. Two windows can use one device, and a window that closes or reloads lets
  go of its own and leaves the other's.
- With `reconnect: true` a device comes back after Bluetooth was off, and after the Mac slept.

On Windows and Linux `bluetooth.isSupported("connect")` is still false. It is a preview: no real Mac has tried it with a
device yet. An app without the permission is built as before.
