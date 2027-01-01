---
"akanjs": patch
---

**In an app, a list opened again is where you left it, also when its rows come late.** A list scrolled half way down, left and opened again by its link, stood at its top where its rows were drawn only after the page had opened, as rows that come from the server are. It now goes to its place as soon as it is long enough.

- It waits ten seconds for that, longer only while the page itself is not drawn yet, and stops once the person scrolls, presses or types, or the page scrolls by itself.
- A page with `remount: false` did this before, and so did one that waits for its rows and turns in place. Where Back lands stays as it was.
- Where the app's CSS has everything scroll smoothly (`scroll-behavior: smooth`), a page opened again stands at its place at once. It slid there from its top.
