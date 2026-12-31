---
"akanjs": patch
---

The in-page assistant finds the form of a page it opens. In a built app a form's code is fetched when the form is first shown, and `navigate` answered before it was there: the model's next turn was offered none of the form's actions, so it could only say that it had no way to fill it in. A piece of `lazy()` that is still on its way now counts as a load, as a `Load.*` section always did, and `navigate` and `goBack` wait for it.
