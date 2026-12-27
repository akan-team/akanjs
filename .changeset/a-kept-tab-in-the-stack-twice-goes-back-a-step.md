---
"akanjs": patch
---

In an app, a page its route keeps with `cache` may be in the stack twice, the one right over the other. A back between
the two is counted now. Before, the app stayed a step behind the browser from that back on.
