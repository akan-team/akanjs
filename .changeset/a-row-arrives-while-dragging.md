---
"akanjs": patch
---

A row of a `DraggableList` can be dragged while the list changes, as when another person adds a row. Letting go threw
`Cannot read properties of undefined (reading 'props')` once the list had grown, and the new order was lost. It is
now handed to `onChange` with the new row in it. If the dragged row itself was removed or moved on meanwhile, the
rows settle back and nothing is reported.
