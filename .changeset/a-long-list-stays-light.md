---
"akanjs": patch
---

A long list on a phone stays quick. While only the list changes, `Load.Units` draws the rows whose record is new, no
longer every row with every window of twenty that lands. With 2,000 rows of a badge, two texts, a button and a menu,
twenty more cost 10 ms where they cost 145 ms. Every row is still drawn when the page around the list is, when a store
changed the list by hand, when the rows are over a minute old, and where `renderItem` takes the index.

`Button` no longer turns the spinner it hides while it is at rest. A page full of buttons had its styles computed again
on every frame, which kept the processor of a phone busy with nobody touching it.

`Select` draws the options an arrow key moves between, not all of them, and lets the browser skip those out of view. A
`renderOption` whose content hangs over its own row is cut off there.
