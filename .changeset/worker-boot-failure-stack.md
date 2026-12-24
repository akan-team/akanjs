---
"akanjs": patch
---

When the page worker starts again and cannot load the pages, the log now shows where it failed. With JSON logs (`AKAN_LOG_FORMAT=ndjson`) or a log stream, only the error's message arrived: the line with the stack was still waiting in the worker when the server ended it.
