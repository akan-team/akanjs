---
"@akanjs/native": patch
---

`discoverServices` of `akanjs/client/native/local-network` drops a device that left while the app was in the background.
When it was the only one, the page went on showing it after the app came back.
