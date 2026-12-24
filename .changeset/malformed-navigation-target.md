---
"akanjs": patch
---

A page navigation request whose target is not a URL answers 400. It answered 500 and wrote a render error to the log, so
anyone could fill an app's error log and its count of failed pages without a page ever failing. An app has nothing to do.
