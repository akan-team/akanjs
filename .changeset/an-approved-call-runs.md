---
"@akanjs/code": patch
---

A write you approve in the `web` profile of `akan code` runs. The approval ended with the turn that asked, so the retry
was a new call, asked again, and never ran.

An approval now stands for the one call it was asked about: the same tool with the same input, once, in that session, in
a worker that resumed it as well. Other input or a second run asks again, and so does the same call after a stop, a new
session or a prompt you send instead. What the profile denies stays denied.

While it waits, the call reads "This waits for the user's approval", where it said that the user had declined it.
