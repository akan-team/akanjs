---
"@akanjs/code": patch
---

`akan code` tells why a stdio MCP server ended also when it ended before a request reached it: its exit code and its last words, where the error was `EPIPE` on Windows. On macOS and Linux a server that runs on but no longer reads what it is sent fails the call within a second. The call waited for its timeout before, ten minutes for a tool, and still does on Windows, where the pipe stays open.
