---
"@akanjs/cli": patch
---

`akan test` gives each run a temp folder of its own (`TMPDIR`, `TMP`, `TEMP`) and removes it when the run ends, passed or
failed. What tests made with `mkdtemp(os.tmpdir())` and never removed used to pile up, tens of thousands of folders on a
machine that runs suites all day. A run that was killed leaves its folder to the next run a day later.
