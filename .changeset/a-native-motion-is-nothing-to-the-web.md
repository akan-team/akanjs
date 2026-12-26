---
"akanjs": patch
---

`gesture`, `navbarMotion` and most differences in `transition` no longer make a page with `rscPatchHeadSafe: true` be
drawn with all its layouts on the web, where only a native app's screens move by them. A `transition` that turns the
navbar's back button from an arrow into a cross still does, also where it does so at some widths only.

API-compatible: `isClosingTransition(transition)` is new in `akanjs/client`, for the framework itself.
