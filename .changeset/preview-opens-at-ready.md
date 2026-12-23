---
"@akanjs/cli": patch
---

`akan preview` with no dev server running opens its page as soon as the server it started answers, not up to 30 seconds
later. It waited for a signal meant for starting several apps in turn, which comes only after the client build that the
page waits for by itself. The first page after such a start has 30 seconds more than `--timeout`, so a large app's first
client build is not reported as a broken page.
