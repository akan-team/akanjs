---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
"create-akan-workspace": patch
---

Commands say sooner and more plainly what is wrong.

- `akan build-ios`, `build-android`, `release-ios` and `release-android` say that the system, the SDK or the JDK is
  wrong before the web build, not after it.
- `akan install-library` knows a name that is not a library at once, without fetching the repository. It ends with `2`,
  as every wrong name on a command line does.
- An unknown command names `akan --help`.
- `akan preview --engine webkit` on Linux or Windows points at `--engine chrome`.
- `create-akan-workspace` prints nothing after the message that refuses a folder, and ends with the code of the command
  that failed.
- A built server whose port is taken says so in one line and ends with `1`. It printed minified code and a stack.
- An app that publishes guarded MCP tools and names no sign-in for them gets a warning at the start of its built server,
  where it got an error.

`akan verify` warns of a `bullmq` or `postgres` of a newer major than Akan.js works with, which a plain
`bun add bullmq postgres` takes: BullMQ 6 breaks the job queue, and postgres 4 holds queries back while the database
gives out no connection. The warning ends with the command that installs the right version. `ioredis` 6 works, so
Akan.js accepts it beside 5.

API-compatible: `checkToolchain` is added to the native build API, and nothing is removed.
