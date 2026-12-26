---
"akanjs": patch
---

A file sent in parts could be answered as sent and then fail, when its key ended while the last part was on its way; a phone app had deleted its copy by then. The answer to the last part now settles it: after a 200 the file is put together, also past the end of its key, and when the file was given up first the part gets a 401, so the person is told.
