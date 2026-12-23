---
"akanjs": patch
---

The status bar of a phone app no longer keeps the older of two theme colors. Two colors set close together, such as a
theme change while the app starts, could reach the shell in the wrong order. Each color now waits for the one before it.
