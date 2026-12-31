---
"akanjs": patch
---

`Load.Units` follows its route when only the page, the limit or the sort of `init` changes. A list that keeps them in the address, as in `/orders?page=2&sort=amountDown`, went on showing the rows of the first address after a press on a page number or a header, and after Back; only a reload showed the right ones. It now draws what the route answered. What a reader turned to by the list's own pager still stays when the route comes again with the same `init`.

Rows somebody chose are let go when the route hands the list another query that does not show them. Before, an order chosen under one search stayed in `<model>Selection` behind the next one, so an action on the chosen rows reached rows no longer on screen. In an app that keeps the page behind, they are ticked again on the way back to it.

A drawer or a second list over the same slice gives it back as it was. After an order list was opened in a drawer over another order list and closed, the list under it could stay on the drawer's page, sort or ticks. It has its own again, without a row removed in the drawer.
