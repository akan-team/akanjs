---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan update-library` names a package to remove only when the update took it out of the library. It also named one that your workspace had taken out of its own copy, although both releases list it.
