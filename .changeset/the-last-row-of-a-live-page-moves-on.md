---
"akanjs": patch
---

A person's own change of the last row of a live page no longer leaves it there when it belongs further down. This was met in a live list that is shown by pages in an order its `.live()` does not name. The changed row stayed the last one of its page, and the row that belongs there was missing until something else had the list read again. It happened whenever the app showed the change before the server had it, and now and then with any other edit. The list is now read again for such a change, after the usual short wait.
