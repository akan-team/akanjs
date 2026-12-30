---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

fix: `create-akan-workspace` with libraries and `akan install-library` finish on a computer without git

Both stopped at the first library with "Command failed: git rev-parse --show-prefix" and left a workspace without `apps`
and `libs`. The same went for a Mac without Apple's command line tools. The library is installed now, and nothing is
committed, as in a folder that is no git repository.
