---
"akanjs": patch
---

A dev server suspended for idleness wakes on a save even when macOS reports file changes late or not at all. While suspended, it now also compares source modification times every 2 seconds.

Before, only a file-change event woke it. With macOS's `fseventsd` backed up, those events can come a minute late or never. A save then did not wake the builder, and only a route request did. The edit itself was never lost: any wake first compares modification times.

Upgrading needs no step.
