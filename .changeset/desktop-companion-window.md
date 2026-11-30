---
"akanjs": minor
"@akanjs/cli": patch
---

feat(native): a desktop window can be a small transparent companion that stays on top

A window could not be a figure floating over the desktop: every window and its webview were painted the theme colour,
none was created below 320×240, and staying on top, off the taskbar or out of the keyboard's way could only be asked
for after it was already on screen, or not at all. `createWindow` now takes what such a window needs from its first
frame, on macOS, Windows and Linux:

- `transparent: true` paints nothing behind the page, the theme colour included, so with `html, body { background:
  transparent }` the desktop shows around what the page draws. `shadow` chooses the window's shadow; a transparent
  window has none unless asked. Linux needs a compositing window manager, and without one the window is opaque.
- `minWidth` / `minHeight` set the minimum inner size at creation, so a 96×96 window appears at 96×96 instead of at
  320×240 and shrinking once the page calls `setMinSize`. A `width` or `height` below the minimum is raised to it.
- `alwaysOnTop`, `skipTaskbar` (Windows, Linux) and `visible: false`, which keeps the window hidden after its page has
  loaded until `show()`, so the page can place it first.
- `focusable: false`: a click does not make it the window that takes the keyboard. On macOS a click may still bring
  the app forward, since the window is not a non-activating panel.
- `visibleOnAllWorkspaces` (macOS, Linux), also as `setVisibleOnAllWorkspaces`. Windows has no such window:
  the option is left out there and the method is unsupported.
- `auxiliary: true` marks a window that goes with the app's windows without being one of them. Closing the last other
  window quits, or hides it with `desktop.quitOnLastWindowClosed: false`, as if the auxiliary one were not there; the
  Dock, a second launch and an op that names no window go to another window; macOS leaves it out of the Window menu.

`setIgnoreCursorEvents(true)` lets clicks and the pointer through the whole window to what is under it, until it is set
back. A Wayland session places every window itself and tells an app nothing of the pointer outside its windows, so a
companion there is neither placed nor moved by the app.

Upgrade: `WindowInfo` (what `appWindow.list()` and `appWindow.create()` answer with) gains `auxiliary: boolean`. Code
that builds one itself, such as a test fake, adds `auxiliary: false`.
