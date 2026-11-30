---
"akanjs": patch
---

fix(native): on Windows an auxiliary window gets no app menu bar, and a skipTaskbar window leaves Alt+Tab and stays off the taskbar

A Windows app with a menu put its menu bar on every window, `auxiliary` ones included, `dock.setVisible(true)` gave
every window a taskbar button again, a `skipTaskbar` one included, and `skipTaskbar` removed only the taskbar button,
so the window stayed in Alt+Tab. An auxiliary window now gets no menu bar (the menu's shortcuts still work in it), a
`skipTaskbar` window is a tool window, which is in neither the taskbar nor Alt+Tab and whose title bar, if it has one,
is the thinner tool-window kind, and `dock.setVisible` leaves it alone.
