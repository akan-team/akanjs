---
"akanjs": patch
---

- **A person who uses the keyboard or a screen reader stays where they are after an action.** The button that removed a row, went on to the next step, stopped an answer of `Agent.Chat` or turned `Model.ViewEditModal` from the view into the form takes itself off the page, and the focus used to fall to the top of the page with it. It now goes to what stands in that place: the next row, the button drawn instead, or the message field of the chat. A press with a mouse or a finger leaves the focus as it was.
- **The first and last page of a list keep the focus on the pager.** "Previous page" and "Next page" of `Pagination` and of `Data.RefPicker` are marked `aria-disabled` at the ends, no longer `disabled`, so a test that looked for `:disabled` takes `[aria-disabled="true"]`.
- **Enter picks the first match of a search in `Select` and `Field.ParentId`.** The match is marked as soon as something is typed, and an option named just as typed comes before one that only holds the words. Enter used to close the list without a choice and throw away what was typed; where nothing matches, the list now stays open with the words in it. An arrow goes on from the marked match: a test that types, presses ArrowDown and then Enter took the first match and now takes the second, so it leaves the arrow out.
