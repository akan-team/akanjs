---
"akanjs": patch
---

The iOS shell measures the time an update has to confirm itself with a clock that is not on Apple's list of APIs an app must
give a reason for, so an app needs no entry for it in its privacy manifest. A test now reads the sources of the shell, its
extensions and every plugin for the APIs of that list and fails where one is called without a declared reason.

API-compatible: no declaration changed.
