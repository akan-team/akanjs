---
"@akanjs/native": patch
---

On Linux with WebKitGTK 2.54 (Debian 13), a muted `<video>` of a page shows the camera. The engine held such a video back
forever: `getUserMedia()` answered, and `play()` never ended.

The camera plugin's own preview on a desktop can be closed with Cancel and Escape while the camera shows no picture yet.
