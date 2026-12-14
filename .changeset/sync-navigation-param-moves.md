---
"akanjs": patch
---

Under `akan start`, a move between two params of one route (`/orders/1` to `/orders/2`) is announced to the screens
kept in sync, and becomes the place this screen last announced, so a back another screen relays onto the entry under it
is no longer dropped. The dev registry's `inspect()` also names the modules that threw (`failedModules`).
