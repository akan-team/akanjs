---
"@akanjs/native": patch
---

The build refuses an iOS extension of a plugin whose `suffix` is `debug`. The debug build of the app has that id
itself, so the two would share one App ID. The message says to change the suffix.

API-compatible: no name or option changed.
