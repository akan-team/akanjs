---
"@akanjs/cli": minor
"@akanjs/devkit": minor
"@akanjs/language": patch
---

`AKAN_TYPECHECKER=bun` typechecks with Bun's own `bun check` instead of the workspace's `typescript`, in `akan typecheck`, `akan verify` and the typecheck of `akan build`. It is opt-in: without the variable nothing changes, and `AKAN_TYPECHECKER=tsc` names the default.

- **What it buys.** On this repository `akan typecheck` of an app or a library takes 0.5 to 1.5 seconds cold where the default takes 5 to 24, and 0.3 to 1.3 seconds warm where the default takes 1.4 to 4. Each checker keeps its own incremental state under `.akan/typecheck`, so switching back and forth costs nothing, and `--clean` clears both.
- **Same report.** A diagnostic has the same file, line, column, code and message under either checker, and one in an env file is still reported by position and code alone, its text withheld. `akan typecheck` and `akan build` print each error as one `file:line:col - error TSxxxx: message` line, with no source excerpt under it.
- **It follows TypeScript 7.** `bun check` is a port of TypeScript 7's checker, whatever `typescript` the workspace installs, so it can report an error that TypeScript 6 accepts: a callback whose parameter is narrower than the declared one, or a union past TypeScript 7's size limit. An editor on TypeScript 7 (`tsgo`) shows the same errors. This repository is clean under both.
- **`typescript` stays at 6.** TypeScript 7's package exports no compiler API (`ts.createSourceFile`, `ts.createProgram`, the language service), which sync, the scanners, the transforms and the editor extension are built on, so the dependency does not move and a workspace changes nothing. `@akanjs/language` now says so in its peer range (`>=5.0.0 <7`), where it admitted a version it crashed on.
- **A check that does not run fails.** A Bun older than 1.5, a crash, or an exit with neither type errors nor the summary of a finished check ends the command with what happened, never with a pass. Any other value of the variable is refused.
