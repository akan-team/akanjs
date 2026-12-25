---
"akanjs": patch
---

In `libs/shared`, a node of a stored rich document whose type is a name every object has, such as `valueOf`, is left
out, as any other unknown node is.
