---
"akanjs": patch
"@akanjs/devkit": patch
---

A page answers 503 with `Retry-After` while the data it reads is away, as the API does. While Postgres restarted or
could not be reached, a call answered 503 `databaseUnreachable`, and the page that made it answered 500. A proxy, an
uptime check or a search engine took that for a broken page instead of one to come back to. The page now gives the
status and the wait its call was given. Akan's own error page says that it will be right back, and a page with
`.error()` shows that view under the new status.

This holds for any error with status 503 that a page does not catch, before a part of the page was sent. After that the
status is out, as before. A tab that opens such a page by a link keeps the page it is on and says that the server cannot
be reached; it used to load the error page in its place.
