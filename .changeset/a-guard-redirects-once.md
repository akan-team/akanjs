---
"akanjs": patch
---

In a CSR app only the first `router.redirect()` or `router.notFound()` of a route guard counts, as on the server, where
it throws. It returns in the app, so a guard that went on could redirect again, and two pages whose guards did so sent
the visitor back and forth without end. The redirect is now made once the guard has ended, or after three seconds, and
one the guard asks for later is dropped with a warning. A guard that has nothing to do after its redirect should return.
