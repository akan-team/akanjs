---
"@akanjs/devkit": patch
---

fix(devkit): the error code scan reads a source tree that has no git repository

`ErrorCodeScan` listed a package's sources with `git ls-files` and threw where git lists nothing, so the scan could
not run on a host that unpacks the sources without their repository. It now reads the sources on disk there. Inside
a repository it still reads tracked files only, so an uncommitted scratch file does not move the page.
