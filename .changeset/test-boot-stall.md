---
"akanjs": patch
---

A signal test's server that boots slowly on a busy machine is no longer taken for one that is stuck. The boot failed as
`TestServer Init Timeout` after thirty seconds on the clock; it now fails after thirty seconds in which it hardly used the CPU.
The thirty seconds a signal test's hook has grow with the machine's load once there is more to run than there are cores.
