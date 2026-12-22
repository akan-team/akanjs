---
"akanjs": patch
---

On macOS 15 and older, SQLite gathers its planner statistics at boot and daily, as on every other system. Bun on macOS
runs the system's SQLite, and one older than 3.46 skipped the step, so a filter could read every live row instead of its
declared index.
