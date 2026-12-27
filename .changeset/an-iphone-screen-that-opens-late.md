---
"akanjs": patch
"@akanjs/native": patch
---

On iOS 26 `camera.pickImages`, `share.share` and the three calls of `filePicker` failed at once with `INTERNAL` while their screen was still opening, and what the person then chose reached nobody. They now wait for the screen and answer with the choice.
