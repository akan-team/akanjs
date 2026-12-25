---
"@akanjs/code": patch
"@akanjs/language": patch
"@akanjs/vscode": patch
---

`akan code` says when it failed, and cleans up after itself.

- **Exit codes:** `akan code "<prompt>"` exits `1` when the model call failed after its retries or the answer was cut off
  at the output limit, with the reason on stderr. It exited `0` and printed nothing, so a script that calls it may now
  see a failure it missed before. A finished turn stays `0`, and stderr says when the model answered nothing. The
  full-screen session shows a failed call as an error too.
- **MCP servers:** a server that exits ends the calls waiting on it at once, with its exit code and its last lines of
  stderr, instead of after 30 seconds. One tool call may take ten minutes instead of 30 seconds, and `timeout`, in
  milliseconds, on a server's entry in `mcp.json` changes that. Both the limit and an interrupted turn tell the server
  to stop the call.
- **Checkpoints:** in a git repository a session stores only the files that differ from the last commit and reads the
  others from the workspace's own git, to which it writes nothing. The first checkpoint of a repository of 6,900 files
  takes about 1 second and 5 MB instead of 8 seconds and 70 MB. A session deletes its checkpoints when it closes, and
  what earlier sessions left is removed when the next one starts. Every workspace and git worktree kept a full copy for
  good. The copies made before this version go after 14 days without use. An undo no longer changes a file's line endings.
- **`/undo`, `/redo` and `/rewind`** list the files they changed. An undo takes back every change since your prompt, your
  own edits too. The agent's first tool call waits for the checkpoint, which no longer holds edits it already made.
- **An undo deletes only what is new since the checkpoint.** It also deleted files the checkpoint had left out: one
  over 2 MB that got smaller, an ignored `.env` once its line in `.gitignore` was gone, and every new file listed beside
  one that could not be read. These now stay, and the undo names those that changed. It also names a file it could not
  write, which it called restored. Files git ignores are in no checkpoint, so a change to one is not taken back or named.
- **Editor:** after a module folder is deleted or renamed, go to definition and the names derived from it follow without
  "Akan: Reindex", in the VS Code extension and in the language server.
