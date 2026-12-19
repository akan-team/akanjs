---
"@akanjs/code": patch
---

The `akan code` agent runtime moves from pi 1.5.2 to 1.10.0, which takes the fixed `cross-spawn` and `minimatch`. The agent's `find` tool now reads a pattern with a `/` relative to the folder it searches (`**/src/*.ts` matches at any depth), and on Windows an MCP server whose `command` carries its arguments must list them in `args` instead.
