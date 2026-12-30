---
"akanjs": patch
---

A live list that stays open goes on showing what the server holds. These parts of it did not, until the list was read
again:

- The `count` of a list shown in pages stood still when a row of another page left the list or was removed by somebody
  else. It falls now, and the number of pages with it.
- Your own new row was counted twice when it belonged on another page than the one on screen.
- The last page stayed as it was after you removed a row, and after you created one in a list that is not live.
- A new row was put at the end of a page that other rows had left, though the server holds others before it.
- Another sort, page or limit, chosen just after somebody's write or a dropped connection, brought the rows without
  their count, and the `count` stayed old.
- The answer to your own change put an old value back over what somebody wrote after it.
- A row that came in at the moment you chose another filter could land in the list of that filter, though it is not
  part of it, and a row that belongs there could be missed.
- Loading more rows while a row above them left skipped one row, and brought a row back that was changed or removed
  at that moment. Such a press reads the list a second time. A row was skipped as well where another had fallen to the
  end of the page before.

Two things wait for the next read of the list, as before: a page that rows left is not filled up, and a row whose sorted
value sends it past the last one shown stands at the end of the page.

API-compatible: what a live room keeps of its reads has one more method, which is optional, and the socket client has one
more.
