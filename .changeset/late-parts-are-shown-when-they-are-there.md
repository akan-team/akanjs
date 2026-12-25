---
"akanjs": patch
---

What stands under a `.loading()` or in a streamed section is shown as soon as the page has come whole, and at the latest
before React starts. React held a part that had come back until 300 ms after the last paint, and the start of the page's
scripts could make that longer, so a finished page stayed on its loading view for up to half a second.

A part whose place is gone from the document is dropped. React's script for it threw
`Cannot read properties of null (reading 'parentNode')`, which reached the page's error report.
