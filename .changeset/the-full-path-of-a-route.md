---
"akanjs": patch
---

`getFullPath()` of the `router` answers the current route with its locale and `basePath`. Its value was wrong in two
cases: an app without a `basePath` got two slashes after the locale, as `/en//docs/7`, and `getFullPath(false)` in an app
with one got no slash at the start, as `office/docs/7`. They are `/en/docs/7` and `/office/docs/7` now, and the start page
is `/en`, not `/en//`. If you repaired the value yourself, take that out.
