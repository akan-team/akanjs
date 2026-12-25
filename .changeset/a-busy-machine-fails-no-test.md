---
"@akanjs/cli": patch
---

`akan test` gives each test 20 seconds where it had bun's 5, so a busy machine no longer turns a slow one red. A test
that names its own limit keeps it, and `--timeout <ms>` sets another.
