---
"@akanjs/code": patch
---

`akan code` tells why a stdio MCP server ended also when it ended before a request reached it: its exit code and its last words, where the error was `EPIPE` on Windows. A server that runs on but no longer reads what it is sent fails the call within a second. The call waited for its timeout before, ten minutes for a tool.
