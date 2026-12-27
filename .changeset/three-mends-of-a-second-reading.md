---
"akanjs": patch
---

Three mends. `router.push` and `router.replace` with `{ shallow: true }`, called while a component is drawn on the server, log the warning of every other move there again, where 4.0.3-rc.0 threw `window is not defined`. With `i18n.timeZone`, a browser reads a date written with its year last, such as `12-26-2026`, by the app's clock, as the server does. And a page with `transition: "none"` that takes the place of one whose transition follows the window's width stays under the layout that `keep` holds, with all that the layout held.
