---
"@akanjs/native": patch
"akanjs": patch
---

The desktop shell builds with the Rust crates `tao` 0.37.3 and `objc2` 0.6.5. What `tao` mends that an app can meet:

- macOS: text or a link dragged onto a window could end the app, and a window that drew while a dialog attached to it
  could hang it. A closed window kept its memory.
- Windows: a window could flicker when its state changed, a frameless one could be made smaller than its minimum size,
  and one that went full screen while maximized left a gap at the bottom.
- Linux: a touch near the edge of a frameless window could end the desktop session.

On macOS, `setDecorations(false)` no longer ends the app for a window created with `activates: false` and a title bar.

These are in the desktop shell, so they reach computers with the next app build, not with a web update.
