---
"akanjs": patch
---

The framework's own system pages no longer overflow a phone-width viewport: the local "Sub routes" list, and the not-found and error pages when the app's stylesheet does not set `box-sizing`. The card added its padding and border to a 100% width, so at 390px it was 412px wide and its left edge was cut off.

Upgrading needs no step.
