---
"akanjs": patch
---

Every form and list control of `akanjs/ui` can be found, named and used with a keyboard and with a screen reader, and an
app writes nothing for it:

- A `Field`'s label is the name of whichever control is drawn in it, and its description, its message and "required" are
  said with it. Several controls in one field are told apart ("Period Start", "Period End"). A control outside a field
  takes `aria-label`, and one of your own joins its field with `useControlName({})`.
- The clear mark and the chips of a `Select`, the tags of `Field.Tags` and the rows of `DraggableList` are buttons with a
  name. A row is moved with the arrows on its handle, and its new place is said.
- `Dropdown`, `Popconfirm` and `BottomSheet` take the focus when a key opens them, close with Escape and give the focus
  back. Tab stays inside a dialog, a confirmation and a sheet. A `Dropdown` is walked with the arrows, Home and End.
- `ToggleSelect` says which cell is chosen, `Pagination` is a named part of the page, the arrows walk a `Tab.Menus`, a
  `Table` row with `onRow` opens with Enter, `Menu` works without a pointer, and a toast is announced as it appears.
- A closed `Layout.Sider` holds nothing Tab can reach.

The words are in the framework's dictionary (`base.close`, `base.clear`, `base.removeItem`, ...), in every language it
ships. A test that looked for the English names "Close", "Dismiss", "Previous page", "Next page", "Open menu" or "Close
menu" reads the page's language now. The clear mark of a `Select` stands beside its `[role="combobox"]`, no longer in it.

API-compatible: each control's props gain the optional `aria-label`, `aria-labelledby`, `aria-describedby` and
`aria-required` (`ControlNameProps`); `Field.*`, `Dropdown`, `Modal`, `Dialog.Modal`, `BottomSheet`, `Pagination` and
`Tab.Menus` gain the optional `aria-label`; `useControlName` and the `base.*` words are new.
