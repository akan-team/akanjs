---
"@akanjs/code": patch
---

On macOS, a sandboxed `akan code` command may run `mktemp` in a shell whose `TMPDIR` is not the default. `mktemp`
ignores `TMPDIR` there and writes to the user's own temp folder, which the sandbox refused.
