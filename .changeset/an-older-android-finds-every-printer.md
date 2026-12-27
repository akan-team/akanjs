---
"@akanjs/native": patch
---

`discoverServices` of `akanjs/client/native/local-network` finds every device on Android 13 and older. The system looks up
one device at a time there and refuses a second one, so an app that looked for two types at once, or stopped and started a
search, lost devices for good. A device that had just been switched off held up all others as well.
