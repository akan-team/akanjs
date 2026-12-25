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
- **Checkpoints:** a session deletes its copy of the workspace when it closes, and copies that earlier sessions left are
  removed when the next one starts. Each workspace and git worktree kept one for good, 70 MB for a repository of 7,700
  files. The copies made before this version go after 14 days without use.
- **`/undo`, `/redo` and `/rewind`** list the files they changed. An undo takes back every change since your prompt, your
  own edits too. The agent's first tool call waits for the checkpoint, which no longer holds edits it already made.
- **Editor:** after a module folder is deleted or renamed, go to definition and the names derived from it follow without
  "Akan: Reindex", in the VS Code extension and in the language server.
