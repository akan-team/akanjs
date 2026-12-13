---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

feat(devkit): a `*.service.ts` or `*.document.ts` may grow to 2,000 lines

`akan lint` and `akan verify` failed a service or document file past 500 lines (`akan.size.file`), so a module whose
logic is one coherent unit was cut into sibling files that only call each other. Both now share the 2,000-line limit
`akan quality scan` already gave every file, and the scan no longer warns at 500 lines for a service. A Template or
Zone past 800 lines and a Util past 1,000 are still warned about. The other app and lib files keep their 400-line
limit, and a workspace package file its 800.

Upgrade: no step is needed. The next `akan verify` drops from `akan.baseline.json` an `akan.size.file` entry for a
service or document now within the limit; commit that change. A file that was split only to pass the old limit may
be joined again.
