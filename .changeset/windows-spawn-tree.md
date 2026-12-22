---
"@akanjs/native": patch
"akanjs": patch
---

On Windows, what a desktop plugin's `ctx.spawn` child started now ends with the app and with `kill()`, not only the
child itself (#982). Each child gets a job object of its own: before, a `.cmd` tool's program, and anything a tool
started, kept running after the app quit or was killed. The carried server (`native.desktop.server`) has a job of its
own too, so what it started ends when it exits or crashes, and when the app is killed.

On macOS and Linux, what the carried server started now also ends when the app is killed. Before, it ended only when
the server or the app quit by itself.
