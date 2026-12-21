---
"akanjs": patch
---

`ConformanceEnv.tempDir()`'s `remove` (from `akanjs/test`) retries a folder Windows still holds locked for a moment after a test's server process exits, instead of failing the test's cleanup with EBUSY.
