---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

On Windows, the CLI now runs the system's own `tar`, `whoami` and `icacls` from System32. Under Git Bash, Git's GNU
`tar` and `whoami` came first on PATH: its `tar` read `C:` as a remote host and its `whoami` takes no `/user`, so
`akan subspace`, `akan download-env`, `akan upload-env`, `akan push-update` and `akan secret-env --out` failed there.

A command line the CLI prints for you to run again (the rerun hint after a missing operand, the
`bunx -p @akanjs/cli@<version>` hint of the version check) now quotes a word in double quotes on Windows, as cmd and
PowerShell expect, instead of POSIX single quotes, and leaves a backslash path unquoted. `akan preview` and the
dev-port reclaimer end a process tree with `taskkill` named by its full System32 path. Linux and macOS are unchanged.

`akanjs/server/lifecycle/hostPlatform` is a new published subpath naming the Windows facts the CLI, devkit and server
decide on: `keepsModeBits`, `hasPosixSignals`, `system32Path`, `tarCommand`, `treeKillCommand`, `shellWord` and
`isPlainShellWord`.
