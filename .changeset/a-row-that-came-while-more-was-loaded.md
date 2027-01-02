---
"akanjs": patch
---

**A live list that is loaded further no longer lacks a row that came while the next ones were on their way.** An answer that was read just before somebody's change did not hold it, and the page had left the row out as one of those still to be loaded. So it stood nowhere until the list was read again.

- In a list with the oldest first, a comment written as the last ones were being loaded was missing at the end, and `hasMore` said that there was nothing more.
- In a list with the newest first, each new row pushed one off the end of the first page. Where new ones went on coming during the first `loadMoreOf<Model><Suffix>`, those pushed off were missing in the middle.
- In a list sorted by a score or a date that others edit, a row that moved up or down into the part being loaded was missing, or stood there with its old value.

The next rows are now joined with what events told of meanwhile. Where that tells all, the server is no longer asked a second time.
