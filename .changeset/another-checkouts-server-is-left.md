---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan start` first advises another port, by `AKAN_DEV_PORT`, when a dev server of another checkout holds this one. It first advised `akan start <app> --kill`, which stops the server that a colleague or another coding agent works on.
