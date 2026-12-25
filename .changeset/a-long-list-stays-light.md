---
"akanjs": patch
---

A long list on a phone stays quick. `Load.Units` draws a row again when its record, its index or `renderItem` changes,
and no longer with every window of twenty that lands. With 2,000 rows of a badge, two texts, a button and a menu,
twenty more cost 10 ms where they cost 145 ms.

`Button` no longer turns the spinner it hides while it is at rest. A page full of buttons had its styles computed again
on every frame, which kept the processor of a phone busy with nobody touching it.

`Select` draws the options an arrow key moves between, not all of them, and lets the browser skip those out of view. A
`renderOption` whose content hangs over its own row is cut off there.
