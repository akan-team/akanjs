---
"akanjs": patch
"@akanjs/devkit": patch
---

`ScreenNavigator` now slides to the right screen and sizes its screens correctly with three or more menus; two menus render as before.
A workspace scan that reaches the same lib from several apps or libs at once now scans that lib once.
The docs on endpoint `timeout` now say that the handler keeps running after the caller gets the timeout, and how to keep a late write safe.
