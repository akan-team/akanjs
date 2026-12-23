---
"akanjs": patch
---

Starting a second gateway from the same runtime folder no longer breaks the one already serving. At its start a gateway deletes the replica sockets an earlier run left behind, and it deleted those of a gateway that was still running too: the first one then answered some callers 503 and restarted every replica. It now leaves a socket alone when a process answers on it.
