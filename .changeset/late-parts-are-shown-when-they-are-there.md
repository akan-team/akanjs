---
"akanjs": patch
---

What stands under a `.loading()` or in a streamed section is shown as soon as the page has come whole, and at the latest
before React starts. React held a part that had come back until 300 ms after the last paint, so a page that was already
there stayed on its loading view.

While more of such a page is still being read, its scripts are fetched as before but do not start yet: on a slow
processor they ran ahead of the content that had come. They start with the end of the page, 20 ms after nothing more has
come, or after half a second where the page keeps coming in small pieces.

A part whose place is gone from the document is dropped. React's script for it threw
`Cannot read properties of null (reading 'parentNode')`, which reached the page's error report.
