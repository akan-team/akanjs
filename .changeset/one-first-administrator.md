---
"akanjs": patch
---

In `libs/shared`, two that sign up as an administrator at the same moment make one. The first administrator of a new
system, sent twice, became two super administrators, a first single sign-on could store the account twice, and servers
that booted together could each create the root administrator.
