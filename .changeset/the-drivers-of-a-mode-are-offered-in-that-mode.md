---
"akanjs": patch
---

Moving an app's data to another database mode with `akan db-import` stops when the drivers of that mode are not installed yet, and the message now says how to get them: `akan start` with `AKAN_DATABASE_MODE` set to that mode. It said `akan start` alone, which starts an app of several modes in its first one, where nothing is missing and nothing is offered.
