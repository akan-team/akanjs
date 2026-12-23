---
"akanjs": patch
---

A signal test and its set-up have thirty seconds instead of Bun's five. Booting the target's server in a `beforeAll` passed
five seconds when `akan test --parallel` booted several files at once, and each such file failed as
`(fail) … > (unnamed) [5000ms]`. A test or hook that names its own limit keeps it.
