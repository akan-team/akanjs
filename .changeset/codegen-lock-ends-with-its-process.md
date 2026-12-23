---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Two commands started after one was killed no longer write the generated files (`index.ts`, `lib/cnst.ts` and the like)
at the same time. A killed `akan start` or `akan sync` left its lock behind, and two commands taking it over could both
believe they held it. The lock now ends with the process that holds it.

`akan sync`, `akan verify` and `akan start` also no longer hang at full CPU where `local/.akan` cannot be written, as
after a run in a container as root. They say so and go on.
