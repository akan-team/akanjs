---
"@akanjs/devkit": patch
---

`akan verify` and `akan quality scan` finish fast in a workspace whose service methods call one another a lot. The check for a save that loses what others wrote, new in 4.0.3-rc.0, went every way from one method to the next: 25 methods took 13 seconds, and 28 took 100. It reads each method once now and finds the same.
