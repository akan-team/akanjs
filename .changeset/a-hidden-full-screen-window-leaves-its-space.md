---
"@akanjs/native": patch
---

On macOS a desktop window hidden while it is full screen leaves full screen first and is hidden once that has ended. It
used to be taken off the screen at once, and its full-screen space stayed there, all black, until the person moved to
another space: an app that hides its window on ✕ looked as if it had not closed. A window shown again on its way out
stays.

It reaches people with the next installer or app update, not with a web update. API-compatible: no name or option
changed.
