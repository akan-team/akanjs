---
"akanjs": patch
---

fix(native): on Linux an auxiliary window gets no app menu bar, and showing the dock again leaves a skipTaskbar window off the taskbar

A Linux app with a menu put its menu bar into every window, so a small transparent `auxiliary` companion carried an
opaque strip that took its height from the page, and `dock.setVisible(true)` cleared the skip-taskbar hint of every
window, including one created with `skipTaskbar`. An auxiliary window now gets no menu bar (so the menu's shortcuts do
not fire while it has the keyboard), and `dock.setVisible` leaves a `skipTaskbar` window as it was created. The
`skipTaskbar` documentation no longer promises that Windows leaves the window out of Alt+Tab: it removes only the
taskbar button there, and on Linux the window manager decides.
