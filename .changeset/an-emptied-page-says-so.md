---
"akanjs": patch
---

On the web, a page that React took away on an error no boundary caught shows "This page could not be loaded." with a
"Try again" button, in the page's language. It was a blank document, unless the error was a script that did not arrive.
Pages that redirect to each other without end now stop after twenty: the browser loads the last one as a document and
ends a server's round on its own error page, and a round inside the page's stream ends on the notice.
