---
"@akanjs/native": patch
---

On Linux with WebKitGTK 2.54 (Debian 13), a muted `<video>` of a page shows the camera. The engine held such a video back
forever: `getUserMedia()` answered, and `play()` never ended.

With WebKitGTK 2.52 (Ubuntu 26.04) a camera that gives uncompressed pictures still shows nothing, and `play()` never ends.
That is the engine's own fault. Set a time limit on `play()`.

The camera plugin's own preview on a desktop can be closed with Cancel and Escape while the camera shows no picture yet.
