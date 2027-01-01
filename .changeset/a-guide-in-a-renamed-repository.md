---
"@akanjs/cli": patch
---

`akan agent install --check` no longer calls `AGENTS.md` outdated where only the repository's name differs: in a fork, in a mirror, in a checkout without an `origin`, or once a new workspace was pushed to a repository of another name.
