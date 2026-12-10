---
"akanjs": minor
"@akanjs/native": minor
---

feat(native): buttons in widgets and Control Center controls

A widget template takes a new `button` node (`w.button(action, children, { toggle })`). A tap reaches the page as the `widget` plugin's new `action` event, `{ kind, action, at }`, even when the app was not running: taps made meanwhile are kept and arrive once the page listens. A `toggle` names a boolean data path the tap flips at once, so the widget redraws before the app hears of the tap. iOS runs the tap as an App Intent in the widget extension; Android sends it to the widget's own receiver. In a Live Activity a button draws only its label.

On iOS 18 the new `widgets.controls` adds Control Center, lock screen and Action button controls: `{ id, name, symbol }` for a button heard as `action: "press"`, `toggle: true` for a switch heard as `action: "toggle"` with `on`, and `url` for a button that opens the app there. `widget.setControl({ id, on })` sets a toggle from the page; Android answers `UNSUPPORTED`. Controls count toward the ten widgets one extension holds, along with the kinds and the Live Activity.

The iOS build now writes the App Intents metadata the extension needs to run a tap.

Upgrading needs no step.
