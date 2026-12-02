---
"akanjs": minor
---

fix(client): a page that moves with the phone keyboard follows the keyboard's real state after the app comes back

With `keyboard: { resize: "none" }` the page moves itself with the keyboard events. Android sends no hide events for a
keyboard that goes away while the app is in the background, so the page could stay lifted with no keyboard on screen.
A rider in a page kept hidden (a cached page) also kept its lift once the keyboard went down. Now the page asks the
shell for the keyboard's state when the app becomes active, when the page becomes visible, and after a hidden state
change that no hide event follows, and it moves the page to that state at once. Keys going down release every rider
they lifted, shown or not. The Android shell now also sends `willHide` / `didHide` (or `willShow` / `didShow`) when
the keyboard changes with no animation on Android 11 and later, as it already did on Android 10. The JavaScript fixes
reach existing app binaries as an over-the-air update; the shell fix needs a new build.

Upgrade: no step is needed. `Device` gains `reconcileKeyboard()`, and the `native` option of its constructor may carry
`appState`.
