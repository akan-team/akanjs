---
"@akanjs/native": patch
"akanjs": patch
---

A desktop app that crashes on macOS keeps the crash on the computer. The Bun runtime inside a compiled app sends a short
report to Bun's own service when it crashes, unless its environment says no: Bun's version, the kind of system, which of
Bun's features ran, addresses in its code and, when Bun itself gave up, the message it gave up with. The app now starts
with `BUN_ENABLE_CRASH_REPORTING=0`, and so does the server it carries, on Windows as well. A value you set yourself, in
the environment or in `desktop.server.env`, stays.

A crashed Windows app still sends that report, unless the variable was set before the app started: Bun reads it there
before the app's first line runs.

The workers and hosted apps of a server get the server's `BUN_ENABLE_CRASH_REPORTING` too.
