---
"akanjs": patch
---

A live list that stays open goes on showing what the server holds. These parts of it did not, until the list was read
again:

- The `count` of a list shown in pages stood still when a row of another page left the list or was removed by somebody
  else. It falls now, and the number of pages with it.
- Your own new row was counted twice when it belonged on another page than the one on screen.
- The last page stayed as it was after you removed a row, and after you created one in a list that is not live.
- A row whose sorted value sent it past the last row on screen stayed there as the last one, and the row that belonged
  in its place was missing. The same happened to a new row at the end of a page that other rows had left. The list is
  read again for them now, and for a row that another value moves on a later page. In a slice with `payload: "id"`, a
  row that a change brings up from a later page appears.
- Another sort, page or limit, chosen just after somebody's write or a dropped connection, brought the rows without
  their count, and the `count` stayed old.
- The answer to your own change put an old value back over what somebody wrote after it.
- A row that came in at the moment you chose another filter could land in the list of that filter, though it is not
  part of it, and a row that belongs there could be missed.
- Loading more rows while a row above them left skipped one row, and brought a row back that was changed or removed
  at that moment.
