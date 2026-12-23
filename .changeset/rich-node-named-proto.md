---
"akanjs": patch
---

In `libs/shared`, a stored rich document cannot take down the page that draws it. A node typed `__proto__`, `valueOf` or
another name every object inherits was looked up as a plugin's stand-in, which threw in `StaticContent` while the page
was rendered. It is left out, as any other unknown node is.
