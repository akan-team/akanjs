---
"akanjs": patch
---

A page that Firefox brings back whole works on. Someone who followed a link out of an app and came back with the back button could meet a page that no longer moved: in the browser build every link changed the address and left the page as it was, and on the web whatever a component changed after the return stayed undrawn, if anything had changed as the page was left. Only a reload helped. Chrome and Safari were never affected.

API-compatible: no name or option changed.
