---
"akanjs": patch
---

fix(native): on Windows a companion window opens at its own size without taking the keyboard, gets no app menu bar, and stays out of the taskbar and Alt+Tab

A Windows app with a menu put its menu bar on every window, `auxiliary` ones included, `dock.setVisible(true)` gave
every window a taskbar button again, a `skipTaskbar` one included, and `skipTaskbar` removed only the taskbar button,
so the window stayed in Alt+Tab. An auxiliary window now gets no menu bar (the menu's shortcuts still work in it), a
`skipTaskbar` window is a tool window, which is in neither the taskbar nor Alt+Tab and whose title bar, if it has one,
is a tool window's, and `dock.setVisible` leaves it alone.

A window smaller than Windows' own minimum (136 px wide at 100%) now opens at the size it asks for: a frameless one
came out at that width and, while still hidden, reported its size as if it had a frame. A `focusable: false` window no
longer takes the keyboard when it is created or shown; a click into its page still does, since WebView2 activates the
window it is in.
