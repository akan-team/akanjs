---
"akanjs": patch
---

A move asked for while an async `useNavigationGuard` or `router.addNavigationGuard` guard is deciding is no longer
refused. The newest one takes the place of the move being decided and is asked about once that answer is in. The same
move asked for again, as by a second tap, is neither asked about twice nor made twice, and `router.navigation()` of the
move that gave way follows the one made. A guard that moves the router itself while it decides now has that move made
in place of the visitor's, and must not wait for it.
