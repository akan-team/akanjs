---
"akanjs": patch
---

An app that declares a library's store again with an action of the same name keeps its own version for the whole visit. A
page loads only the stores it names, so the library's store could load again on a later page, after the app's, and its
version of the action, its slice's version and its `static silent` then took the app's place until the next reload.
