---
"akanjs": minor
"@akanjs/cli": patch
---

feat(native): a desktop window can sit above the Dock, take a click without bringing the app forward, and stay out of screen capture

A window floating over the desktop all the time, such as a character walking along the bottom of the screen, could not
be one on macOS. `alwaysOnTop` reaches only the floating level, which the Dock and the menu bar cover. Any click on the
window brought the app forward, and the app the user was typing in lost its place. The window also showed in every
screenshot and screen share. `createWindow` takes four new options:

- `level: "normal" | "floating" | "status" | "screenSaver"`, also as `setLevel`. On macOS "status" is over the Dock
  and the menu bar. Windows and Linux have one level above "normal", which all three higher levels map to.
  `alwaysOnTop: true` is `level: "floating"`.
- `activates: false`: a click reaches the page and the app in front stays in front (a macOS non-activating panel).
  Windows and Linux have no such window, so there it is `focusable: false`.
- `contentProtection: true`, also as `setContentProtection`: the window is left out of screenshots, recordings and
  screen sharing on macOS and on Windows 10 2004 and later. It is UNSUPPORTED on Linux, where the window would show.
- `visibleOnFullScreen: true`: with `visibleOnAllWorkspaces`, the window also shows over another app's full-screen
  Space on macOS, where it otherwise never shows. While the app has a Dock icon, this needs `activates: false` too.

Upgrade: `WindowApi` and `WindowHandle` gain `setLevel` and `setContentProtection`. Code that implements one itself,
such as a test fake, adds them.
