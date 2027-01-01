---
"akanjs": patch
---

A live list no longer misses a row for good after the line was lost at a bad moment. It happened when a new row had the list read again, the person refreshed it or turned the page before that read was answered, and their own request then failed. The list did not read again, also once the line was back, and showed the row only after the next change. It now makes the read it still owes as soon as the other request has ended without an answer.

A person's own change of the last row of a live page no longer leaves it there when it belongs further down. This was met in a live list that is shown by pages in an order its `.live()` does not name. The changed row stayed the last one of its page, and the row that belongs there was missing until something else had the list read again. It happened whenever the app showed the change before the server had it, and now and then with any other edit. The list is now read again for such a change, after the usual short wait.
