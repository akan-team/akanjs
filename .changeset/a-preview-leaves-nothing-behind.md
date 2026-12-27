---
"@akanjs/cli": patch
---

`akan preview` ends everything of the dev server it started. It waited for the server alone, so a process the app had started, one that takes longer to end or that ignores Ctrl+C, was still running after the preview. The preview now waits for those too, and ends what is left after two seconds.
