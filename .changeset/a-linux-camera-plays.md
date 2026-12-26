---
"@akanjs/native": patch
---

On Linux with WebKitGTK 2.54 (Debian 13), a muted `<video>` of a page shows the camera. The engine held such a video back
forever: `getUserMedia()` answered, and `play()` never ended.
