---
"@akanjs/cli": patch
"@akanjs/devkit": patch
"create-akan-workspace": patch
---

`create-akan-workspace <name> --libs true` works in a folder that is not inside a git repository (#1194). Installing a
library there reads its files from disk by the `.gitignore` rules, and records the same hash `git ls-files` gives once
the folder becomes a repository.
