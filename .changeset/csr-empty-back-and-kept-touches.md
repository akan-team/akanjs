---
"akanjs": minor
"@akanjs/devkit": patch
---

Three fixes for a phone app's pages (CSR).

- **A swipe back with no page under.** A page opened straight from a push or a deep link, or after its stack was lost, slid out under the finger and stayed out, leaving a blank screen. The swipe, sideways or down, now goes to the app's `indexPath`, as the Android back button does, and on that page it only comes back to its place. A navigation guard sees that move as a `replace`, not a `back`.
- **Clicks under a child that keeps its touches.** In a page that swipes back, and in `ScreenNavigator`, a button inside an element that calls `stopPropagation()` on its touches took no click until the page itself had been tapped once, and again after every drag. Now only the click a drag ends in is dropped.
- **A root layout's query.** A `_layout.tsx` at the app's root, in a route group or under a basePath kept its first value of a `.search()` it declares when only the query moved. It now draws the new one, and a `.breakpoint()` it declares is followed too, on the web as well.

`RouteDefinition.carryArgs(wrapper, render)` is new: the root layout `akan build` generates uses it, so an app built with an older CLI keeps the old behavior until it is rebuilt. No code needs to change.
