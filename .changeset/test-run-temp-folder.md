---
"@akanjs/cli": patch
---

`akan test` gives each run a temp folder of its own (`TMPDIR`, `TMP`, `TEMP`) and removes it when the run ends, passed or
failed. What tests made with `mkdtemp(os.tmpdir())` and never removed used to pile up, tens of thousands of folders on a
machine that runs suites all day. What a killed run left goes at the start of the next one.
