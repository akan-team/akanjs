---
"akanjs": minor
"@akanjs/devkit": patch
---

A navigation guard is told whether the visitor is going back. `router.addNavigationGuard` and `useNavigationGuard` now pass `isBack` beside `kind`, `from` and `to`. It is `true` for a `back`, for the browser's back (a `pop` to an earlier entry, not its forward), and for the `replace` that stands in for a back when no page is under this one: a swipe, a native back button or `router.backOrFallback()`. That last one read the same as a tab bar's own `replace` to the app's first page, so a guard that sends such a back elsewhere had to guess which it was.

Existing guards need no change. Code that builds a `NavigationAttempt` itself, such as a test of a guard, has to name `isBack`.
