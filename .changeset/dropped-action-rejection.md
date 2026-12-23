---
"akanjs": patch
---

`void st.do.x()` no longer ends as an unhandled rejection when the failure is already dealt with: an `Err` the person
saw as a toast, such as a wrong password, an action its store lists in `static silent`, or an abort. Each of them was
sent to the server as a browser error. A caller that awaits the action still gets the original error. An error that is
not an `Err`, such as a `TypeError` in the action, is still unhandled when nobody reads it, so the page's error reports
keep showing it.
