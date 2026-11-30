---
"akanjs": patch
---

fix(native): a login shell that used up the PATH probe's time is not asked a second time

`ctx.userPath()` asks the user's shell as an interactive login shell, then as a login shell only, both within one
timeout. A timer can fire slightly early, so an interactive ask that hung until the timeout could leave a fraction of
a millisecond on the clock, and the second ask then started anyway and sometimes answered. Once an ask runs out of
time, the probe now stops there.
