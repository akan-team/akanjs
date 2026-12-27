---
"akanjs": patch
---

`lazy(…, { suspense: true })` of `akanjs/webkit` keeps the server's HTML of a part until its code is there and has taken
over, also when an effect changes what the part is given meanwhile. The `loading` content came up for a moment as the
code arrived, and what a visitor had typed into the part by then was lost.
