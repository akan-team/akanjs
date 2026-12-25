---
"@akanjs/code": patch
"@akanjs/devkit": patch
---

`/undo` in `akan code` takes back what the session did since your last prompt, and nothing else. It took back every change
in the folder, so a file you saved meanwhile, or another session wrote, was lost with the agent's.

- **The session's own changes** are the files its tools wrote, all its commands changed, what its sub-agents did, and what
  the check after a turn fixed.
- **A file you or another program changed** stays as it is, also when the agent changed it too, and is named.
- **`/undo all`** takes those back as well, as `/undo` did until now. `/rewind [id] all` does the same for an earlier
  checkpoint.
- **`/redo`** brings back only the files the undo changed, and leaves one that changed since.
- **While a turn, a background task or the check after a turn still runs**, the three commands do nothing and say what to
  wait for or stop.
- **A file git ignores** that one of the agent's file tools changed, such as `.env`, is named. No checkpoint has a copy.

A file you save while a command of the agent runs counts as the command's.
