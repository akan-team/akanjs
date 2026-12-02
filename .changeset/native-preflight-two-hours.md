---
"akanjs": patch
---

A native app's preflight answer is now kept for two hours instead of ten minutes (`access-control-max-age: 7200`). The page of a native shell is cross-origin to the API, so each call with a bearer header is preceded by an `OPTIONS` request, and the browser caches that answer per URL: an app that opens many records paid a second round trip on most of its calls, again every ten minutes. Android's WebView keeps the answer for the full two hours; WebKit caps it at ten minutes whatever is sent, so iOS and macOS behave as before.

Upgrading needs no step. A server that changes which origins it allows (`CrossSiteGuard.configure`) should expect an app that already holds an answer to keep using it for up to two hours.
