---
"akanjs": patch
---

- `Data.CardList` and `Data.TableList` used without `Data.ListContainer` show "Try again" when their first load failed.
  They said that there is no data. `init` of `Data.CardList` also reaches a slice that takes arguments.
- The record picker of a filter (`Data.QueryMaker`) says that its rows could not be loaded and offers "Try again". It
  showed the key of the error above "no data".
- `Tab.Menus` go on in another row when they are wider than their place. Six tabs made the whole page scroll sideways on
  a phone. Menus that stand in a scrolling box of your own need `className="flex-nowrap"` to stay in one row; a column,
  and menus that scroll themselves, are as before.
- In `libs/util`, `Upload` around plain content is a button for the keyboard: Tab reaches it, and Enter or Space opens
  the file picker.
