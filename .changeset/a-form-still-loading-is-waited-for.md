---
"akanjs": patch
---

The in-page assistant finds the form of a page it opens. In a built app a form's code is fetched when the form is first shown, and `navigate` answered before it was there: the model's next turn was offered none of the form's actions, so it could only say that it had no way to fill it in. `navigate` and `goBack` now wait for a piece of `lazy()` whose own fallback stands on the page in front, one with `suspense: true` or `ssr: false`, as long as they wait for a `Load.*` section: a few seconds at most.
