---
"@akanjs/cli": patch
---

`akan start --kill` on a busy Windows computer no longer says a port is still held by the app it just tried to stop.
`taskkill` had 3 seconds before it was cut short, and now has 20.
