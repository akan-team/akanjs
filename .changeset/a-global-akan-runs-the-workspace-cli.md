---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A global `akan` runs the `@akanjs/cli` that the workspace has installed, whatever release either is of, so one install
serves every workspace. Arguments, stdin, signals and the exit code are the workspace CLI's own, and a terminal gets one
line on stderr that says which version runs. `akan update` and `akan create-workspace` run on the CLI you started, and so
does every command with `AKAN_ALLOW_VERSION_MISMATCH=1` or after `bunx -p @akanjs/cli@<version>`.

`akan --version` prints the version of the workspace's CLI, and a differing global one on stderr; it runs nothing of the
folder. A workspace that lists `@akanjs/cli` and has no whole copy of it is told to run `bun install`. A workspace that
does not list it keeps the warning, and the refusal of a CLI of another major or minor version.
