---
"@akanjs/devkit": patch
---

`SysExecutor.applyTemplate` scans again after it writes a template, so the barrels, `akan.<type>.json` and dependency
files of that run include the module the template created. The second scan used to return the scan it had cached
before the template ran. The scan before the template no longer writes, so the generated files are written once.
