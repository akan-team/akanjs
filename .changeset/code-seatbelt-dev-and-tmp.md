---
"@akanjs/code": patch
---

`AKAN_CODE_SANDBOX` on macOS no longer breaks ordinary commands. The Seatbelt profile denied every write, `/dev/null` and the open file descriptors included, so a redirection such as `2>/dev/null` failed and Apple's `git` (an `xcrun` shim that writes to `/dev/null`) exited with 72 before it ran. Both modes now allow writes to `/dev/null`, `/dev/zero`, `/dev/tty` and `/dev/fd/*`, and `workspace-write` also allows the user's temporary folder (`$TMPDIR`, under `/var/folders`), as the Linux sandbox already gives commands a writable `/tmp`. Writes outside the workspace and into `.git` stay refused.
