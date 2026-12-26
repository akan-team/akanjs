---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

An app that declares only `multiple` or `cluster` in `database.modes`, in a workspace without their packages, is told by
`akan verify` to install them, with the command. It was told to declare the mode it had declared already.

`akan update-library` asks for `git add` on the conflicts that are still open, not for a commit.
