---
"@akanjs/code": patch
---

Commands the agent runs in their own process group now end when `akan code` is stopped by SIGTERM, SIGHUP or SIGINT, not only on a normal exit; a host that handles the signal itself keeps its own exit behaviour.
