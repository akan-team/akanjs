---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

On Windows, a command line the CLI prints for you to run again (the rerun hint after a missing operand, the
`bunx -p @akanjs/cli@<version>` hint of the version check) now quotes a word in double quotes, as cmd and PowerShell
expect, instead of POSIX single quotes, and leaves a backslash path unquoted. `akan preview` and the dev-port reclaimer
end a process tree with `taskkill` named by its full System32 path, so a `taskkill` program in the current folder or
earlier on PATH is not run instead. Linux and macOS are unchanged.
