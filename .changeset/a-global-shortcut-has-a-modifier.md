---
"akanjs": patch
"@akanjs/native": patch
---

A desktop app's global shortcut holds `CmdOrCtrl`, `Cmd`, `Ctrl` or `Alt`, so a key a person types with always reaches the
app they are in. `F1` to `F20` work alone or with `Shift` as before, and an accelerator in a menu may be any key. A
shortcut without one answers `INVALID_ARGS`, with what to add in the message. People get this with the next release of
the desktop app.

API-breaking: `onShortcut` and `register` of `akanjs/client/native/global-shortcut` refuse a key alone or with `Shift`,
such as `K`, `Space` or `Shift+K`: write `CmdOrCtrl+Shift+K`, or take a function key.
