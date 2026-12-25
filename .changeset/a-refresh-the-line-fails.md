---
"akanjs": patch
---

A `router.refresh()` that the line fails leaves the page as it is: what is drawn, what was typed and the scroll. It is
tried again by itself, after a growing wait and at once when the browser is back online or the tab is shown. Before, a
web page loaded its document again, which on a dead line is the browser's own error page and behind a restarting server
the proxy's 502 page; in a native app the page was replaced by the failed notice. A page is now drawn again only once its
whole answer is in, so an answer cut in the middle no longer puts a notice where a section was fine. A page of another
build is still loaded as a document.

A page change the line fails keeps the page on screen, says "Cannot reach the server" in a toast, and can be pressed
again; `router.push` and `router.replace` reject with an error named `RscFetchFailed`. This holds for no connection, a
proxy's 502, 503 or 504, an answer that breaks off before the page is drawn, which used to leave a blank document, and a
request that goes silent: it is given up after a minute, or as the browser comes back online. A Back or a Forward whose
page does not come returns to the entry of the page on screen. A part that breaks off after its page was drawn shows a
notice in its place, until the refresh that follows brings it.

In a native app a guard or a `Load.Stream` value that the line fails to read again keeps its last answer too.
