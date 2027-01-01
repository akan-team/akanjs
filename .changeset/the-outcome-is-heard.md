---
"akanjs": patch
"@akanjs/devkit": patch
---

- **A screen reader hears what an action left behind.** A search, a filter, a sort or another page of `Load.Units` and `Data.ListContainer` is told as "3 results, page 2 of 3"; a record removed with `Model.RemoveWrapper` or from a row of `Data.ListContainer` is told as removed. Both were only drawn.
- **A `Button` whose action was refused no longer ends with "Processing...".** The refusal was said first and the words of the work after it.
- **More has a name.** The dialog of `Model.New` and `Model.Edit` is named by its model where no `renderTitle` is given, the back button of `Layout.Navbar` says "Go back", and the button that closes `Agent.Chat` says "Close", no longer "Cancel".
- **The pages of `akan create-crud-page` have a main landmark and a heading**, so a person who moves to one with a screen reader is led to where it starts.

API-compatible: the `base` dictionary gains the keys `listFound` and `pageOf`; no key is removed or renamed.
