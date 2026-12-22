---
"@akanjs/native": patch
"akanjs": patch
---

On Windows, what a desktop plugin's `ctx.spawn` child started now ends with the app and with `kill()`, not only the
child itself (#982). Each child gets a job object of its own: before, a `.cmd` tool's program, and anything a tool
started, kept running after the app quit or was killed.
