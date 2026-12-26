---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

An app on Windows talks to Bluetooth LE devices as one on a phone, a Mac or Linux does, with the same functions, states and
error codes: `scanDevices` and `connectDevice` from `akanjs/client/native/bluetooth`, once `native.permissions` names
`"bluetooth"`.

- Windows asks nobody. `bluetooth.getState()` says `unsupported` on a PC without an adapter.
- `bond: true` pairs the device first, and the app asks in a small window. A device whose number is only printed on it is
  paired in the settings of Windows.
- An `.msix` names Bluetooth among what the app uses, which the Microsoft Store shows. An app without the permission is
  packaged as before.

It is a preview: no real PC has tried it with a device yet.
