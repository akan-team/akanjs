---
"akanjs": patch
---

Lists, pagers and tabs keep the reader's place.

- `Data.ListContainer` shows "Try again" when its first load failed, and asks for the filter on screen then. It said
  that there is no data.
- Its "more" menu stays open while the list is read again, and the sort and the menu keep the keyboard focus. The
  toolbar built both anew whenever the list changed.
- A row of `Data.TableList` with `onItemClick` opened when its own edit or remove button was pressed, and again from
  the buttons of the removal's confirmation. Its actions no longer reach the row.
- `Pagination` over ten pages fits a phone inside a list or a `Table`. On a 320 px screen "previous" and page 1 stood
  left of the screen, where nothing scrolls to them.
- A page picked by keyboard keeps the focus on its number. The focus moved to another page, and a second Enter went there.
- A `Tab` whose `defaultMenu` is `disabled` and stands first shows the first menu that is on. It showed no panel.
- The tile of `Data.Dashboard` a list is narrowed by says so to a screen reader (`aria-pressed`).

In `Data.ListContainer`, `renderInsight` is called and no longer mounted, as `renderDashboard` and `renderQueryMaker` are.
