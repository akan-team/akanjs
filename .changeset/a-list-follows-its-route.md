---
"akanjs": patch
---

`Load.Units` follows its route when only the page, the limit or the sort of `init` changes. A list that keeps them in the address, as in `/orders?page=2&sort=amountDown`, went on showing the rows of the first address after a press on a page number or a header, and after Back; only a reload showed the right ones. It now draws what the route answered. What a reader turned to by the list's own pager still stays when the route comes again with the same `init`.

Rows somebody chose are let go when the route hands the list another query, as `setQueryArgsOf<Model>` has always done. Before, an order chosen under one search stayed in `<model>Selection` behind the next one, so an action on the chosen rows reached rows no longer on screen. In an app that keeps the page behind, they are ticked again on the way back to it.
