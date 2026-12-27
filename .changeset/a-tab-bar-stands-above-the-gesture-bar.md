---
"akanjs": patch
---

In Chrome on Android, the bottom bar of a browser build stays above the phone's gesture bar once the address bar has
gone. The space for it was read once at the start, when Chrome gives none, so the gesture bar lay over the middle tab.
