---
"akanjs": patch
---

In a phone app a page that failed because the server was out of reach draws itself once the line is back. Until now its
notice stayed until someone pressed "Retry", though a page already drawn had its refresh repeated. It asks after a
growing wait, and at once when the device is online again or the app is shown; the notice stays up while it is asked, so
nothing flickers, and its button still asks right away. A page that failed for any other reason waits for the button.
