---
"akanjs": patch
---

**In an app, a list opened again or gone back to is where you left it, also when its rows come late.** A list scrolled half way down, left and opened again by its link, stood at its top where its rows were drawn only after the page had opened, as rows that come from the server are. So did one gone back to from five or more pages on: the app keeps the last four pages as they were, and draws one further down anew. Either now goes to its place as soon as it is long enough.

- It waits four seconds for that, longer only while the page itself is not drawn yet, and stops once the person scrolls, presses or types, or the page scrolls by itself.
- A Back to one of those last four pages stays as it was: the page stands at its place at once, or at its own end where it has grown shorter.
- Where the app's CSS has everything scroll smoothly (`scroll-behavior: smooth`), a page opened again stands at its place at once. It slid there from its top.
