---
"akanjs": patch
"@akanjs/native": patch
---

A phone app whose line was lost while it downloaded a new web bundle goes on with the download when the line is back or
the app is opened again, with the files it already has. `updates.check()` and `updates.download()` reject with
`retryable: true` for a lost line, on iOS and Android. An app shell built before this version does not say so, and its
failed download is tried again after ten minutes as before.
