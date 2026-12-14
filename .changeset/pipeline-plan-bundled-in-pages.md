---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A server's pages bundle now carries `@akanjs/devkit/pipeline/plan` inside it instead of importing it at runtime. The rest of `@akanjs/devkit` still stays external. A production image installs no devkit, so a page that reached the pipeline plan contract (a CI server's page, through its lib) failed to load there, though `akan verify` and the dev server passed.
