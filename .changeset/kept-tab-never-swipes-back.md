---
"akanjs": patch
---

A bottom tab no longer swipes back. A tab that does not slide, switched with `replace` in place of a pushed page,
takes that page's swipe back over (#852), so a project's sub-tabs keep leaving as the project page would. A tab the
app keeps mounted (`cache: true`, as every top-level route is by default) is a bottom tab, the root of its stack, and
took the swipe over too: after a pushed screen was replaced by a tab (a settings section going home, a sign-in
landing, a "go to this tab" button), every tab turned to afterwards swiped back onto the page under it. A kept tab now
takes nothing over.
