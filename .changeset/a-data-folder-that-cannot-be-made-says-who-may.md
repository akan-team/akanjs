---
"akanjs": patch
---

A server whose SQLite folder does not exist yet, in a place it may not write, now says which user it runs as, which folder stopped it, who owns that one, and the command that makes the folder it was asked for. It ended in a long `EACCES: permission denied, mkdir` trace instead. It is the first start of a server that runs as a user of its own beside a build folder that root owns.

The command changes the folder that was asked for and none above it, and quotes a name with a blank or a sign a shell reads. For uploads whose folder was missing, it named the nearest folder that was there, which could be `/var/lib` or `/`: do not run such a line.
