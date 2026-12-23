---
"akanjs": patch
---

A signal test's server no longer fails to start because its port is taken. It listened on 38080 plus the worker's id,
inside the range Linux hands to outgoing connections, and tried the same taken port five times. It now takes 24080 plus
the worker's id, outside that range, and moves 1,000 higher when another process holds the port.

API-compatible: the default test port changed; a port given as an option is used as it is.
