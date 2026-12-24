---
"akanjs": patch
---

- `onBlur` and `onKeyDown` given to `Input` and its `TextArea`, `Password`, `Email` and `Number` run. The control's own handler took their place before; it now runs after yours, and `preventDefault()` in yours keeps it from running. Escape still leaves the field, so `onBlur` runs on it too.
- A tag typed into `Field.Tags` is added when the field is left, as it was meant to be; Escape drops it.
- `disabled` on `Field.Parent`, `ParentId`, `Children` and `ChildrenId` disables the control. It only kept the list from loading, so the value could still be cleared.
- A `Dialog` leaves the focus in a field with `autoFocus`, and a screen reader no longer reads a whole form out as the dialog's description.
