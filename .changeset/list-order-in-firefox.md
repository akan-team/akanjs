---
"akanjs": patch
---

A `Load.Units` without a `sort` shows its rows in the server's order in Firefox. It showed every such list upside down
there, because the default comparator called each row greater than the next.
