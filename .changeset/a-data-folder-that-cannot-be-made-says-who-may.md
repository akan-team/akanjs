---
"akanjs": patch
---

A server whose SQLite folder does not exist yet, in a place it may not write, now says which user it runs as, who owns the folder and the command that mends it. It ended in a long `EACCES: permission denied, mkdir` trace instead, while a folder that was already there got the clear line. It is the first start of a server that runs as a user of its own beside a build folder that root owns.
