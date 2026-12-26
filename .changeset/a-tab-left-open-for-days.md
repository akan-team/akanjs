---
"akanjs": patch
---

A tab that stays open while a person goes through thousands of pages no longer keeps a scroll offset and a focus place
for each of them: it remembers those of the entries a browser can still go back to. A form's relation field keeps at
most 500 rows it looked up by id, besides the ones on screen; it kept each one until the page was loaded anew.
