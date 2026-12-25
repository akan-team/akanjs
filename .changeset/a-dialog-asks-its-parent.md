---
"akanjs": patch
"@akanjs/devkit": patch
---

Dialogs, lists and buttons of `akanjs/ui`:

- A `Modal` (and a `Dialog` around `Dialog.Modal`) with `open` and `onCancel` stays until you pass `open={false}`.
  Before, it closed by itself while your state still said it was open, and could not be opened again. `onCancel` can now
  refuse: `if (saving) return;`. If yours only noted the dismissal and let the modal close itself, set `open` to
  `false` in it. A modal without `onCancel`, or one opened from its own `trigger`, closes by itself as before.
- Selecting text in a dialog and letting go outside it no longer closes the dialog.
- When a dialog or a sheet hands over to the next one, closing the last returns the focus to what opened the first. A
  field with `autoFocus` in the next one keeps the focus.
- In a phone app a `BottomSheet` ends at the keyboard, as `Modal` does, and both bring the field being typed in back into
  view. Drop padding of your own that made room for the keys. Its handle can be dragged down with a finger.
- `DraggableList` and `Field.TextList` can be reordered with a finger, and scrolling past the handle changes nothing.
- `InfiniteScroll` (`Load.Units` on a phone) shows "Try again" after a load that failed, and asks again by itself when
  the connection returns.
- `Model.ViewWrapper`, `EditWrapper`, `NewWrapper`, `Model.Remove`, `Copy` and the triggers of `BottomSheet` and
  `Layout.Sider` can be reached and pressed with the keyboard when they hold no control of their own. The wrapper is the
  button then and is laid out: one that was `contents` is `inline`. In a flex or grid parent, put a class such as
  `flex-1` on the wrapper (`className` of the `Model` ones), or hand over a trigger that is a `<button>` itself, around
  which the wrapper stays `contents`.
- `ScreenNavigator` keeps its screen when the phone is turned, a swipe goes on from the screen a tab went to, and the
  screens not shown take no focus.
- The table view of `Data.ListContainer` follows `actions` and `columns` as they change, and its rows are no Tab stops.
- `Button` stays focused while it works: it is `aria-disabled` and `aria-busy` rather than `disabled`, so a style or a
  test that looks for `:disabled` on a working button needs `[aria-busy="true"]`. `onSuccess` is not called once the
  page has changed, be it by the person or by `onClick` itself: a click that navigates closes its dialog in `onClick`.
- A toast sent without a `duration` stays as long as its text takes to read: 3 seconds at least, 5 for an error, 20 at
  most. It does not leave while it is hovered or focused.
- The copy buttons work on a plain-http address, and say so when nothing could be copied.
- With "reduce motion" on, sheets, drawers, toasts and screens are at their place at once.
- An open `Layout.Sider` is a dialog that keeps Tab inside; a `Tooltip` describes the control it is on; `ThemeToggle`,
  `ObjectId` and the actions of `Data.Item` have names; a status and a role are printed in the reader's language; long
  words wrap in `Radio` and `Empty`.

`akan preview` waits for an `aria-disabled` control as it does for a `disabled` one.

API-compatible: `ShellState.messagesWith` also takes a message without a `duration`; the `StatusTag` and `RoleTags` of
`Data.Item` gain optional props; `base.menu`, `base.theme`, `base.devMode` and `base.nameOfModel` are new words.
