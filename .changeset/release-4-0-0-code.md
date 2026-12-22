---
"@akanjs/code": major
---

The agent lints and formats through Bun, as the workspace does in 4.0, and runs on pi 1.10.0. It needs Bun 1.5 or later.

- **Lint and format.** After an edit the agent's file is formatted with `bun fmt`, and the errors `bun lint` reports in it are appended to the tool result. Biome is no longer used.
- **Runtime.** The agent runtime moves from pi 1.5.2 to 1.10.0, which takes the fixed `cross-spawn` and `minimatch`. The `find` tool now reads a pattern with a `/` relative to the folder it searches (`**/src/*.ts` matches at any depth).
- **Upgrading on Windows.** An MCP server whose `command` carries its arguments must list them in `args` instead.
- **Smaller package.** It is published without its own tests: 159 files and 1.13 MB unpacked become 110 and 0.68 MB.
