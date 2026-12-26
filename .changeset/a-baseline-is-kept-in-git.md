---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

The `.gitignore` of a new workspace hid `akan.baseline.json` and `akan.budget.json` from git, by the pattern meant for
the manifests `akan sync` writes. A baseline stayed on the machine that recorded it, and `akan lint` failed on every
breach in it in a colleague's clone and in CI, also for a library that ships one, such as `shared`. New workspaces now
commit both files.

In a workspace made earlier, `akan sync`, `akan quality baseline` and a failing `akan lint` name the pattern and the
line to add: `!akan.baseline.json` at the end of `.gitignore`. Commit both files.

`akan subspace push` from such a workspace now commits its own record, `akan.subspace.json`, which the same pattern hid.
