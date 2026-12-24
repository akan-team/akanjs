---
"akanjs": patch
---

In `libs/shared`, a phone or browser that changes hands stops showing the previous person's notifications.

- A device token registered by one account leaves every other account that held it.
- Signing out drops the token its session registered, also on an app installed before it kept a device ID.
- An account keeps the 20 devices that registered last, instead of every one it ever had.
