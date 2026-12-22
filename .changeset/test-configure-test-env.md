---
"akanjs": minor
---

`configureTestEnv()` from `akanjs/test` gives a test with no test server the target's `testing` env, so code that reads `getEnv()`, such as an adapter's send step, runs under `akan test` without a signal test. It restores the env after the file. Without it, `getEnv()` in a test now names this helper instead of blaming the build.
