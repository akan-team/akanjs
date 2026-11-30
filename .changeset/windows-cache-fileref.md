---
"akanjs": patch
---

fix(native): on Windows a file in the filesystem plugin's `cache` base is served by its FileRef

On Windows the `cache` base is `%LOCALAPPDATA%\<id>\files`, inside the machine-local folder the shell keeps its own
storage in, so `readFile` refused to hand out a FileRef for any file there ("is in the app's own storage and cannot
be served"), and a range request on one failed the same way. That folder is now as servable as the `data` base's,
while the rest of the shell's storage stays refused.
