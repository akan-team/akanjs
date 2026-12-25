---
"@akanjs/code": patch
"@akanjs/devkit": patch
---

`/undo` in `akan code` takes back what the session did since your last prompt, and nothing else. It took back every change
in the folder, so a file you saved meanwhile, or another session wrote, was lost with the agent's.

- **The session's own changes** are what its tools, its commands and its sub-agents changed, and what the check after a
  turn fixed in those files.
- **What you or another program wrote** stays. A file the agent changed after you goes back to how you left it, also when
  a command moved, stashed or deleted it, and is named. When its place is taken, it stays where the command put it.
- **`/undo all`** takes your changes back as well, as `/undo` did until now. `/rewind [id] all` does the same for an
  earlier checkpoint.
- **`/redo`** brings back only what the undo changed, and leaves a file that changed since. Your changes are still yours
  after it.
- **A checkpoint an undo went behind** is no stop for the plain `/undo` any more. `/rewind` still reaches it.
- **While a turn, a background task or the check after a turn still runs**, the three commands do nothing and say what to
  wait for or stop.
- **A file git ignores** that one of the agent's file tools changed, such as `.env`, is named. No checkpoint has a copy.

What you save while a command of the agent runs counts as the command's. While the check after a turn runs, that holds
only for the files the agent itself had changed.
