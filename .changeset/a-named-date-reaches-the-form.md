---
"akanjs": patch
---

`partial={{ day }}` opens the form on that day. Until now a date named in `partial` of `Model.New` and
`Model.NewWrapper`, or in `edit` of `Load.Edit` and `Model.EditModal`, was dropped, and the form showed the model's own
default or the one `init<Model>` gave.

The date is that form's alone: the blank form after a save does not have it. A draft begun on it takes the date the next
button names, unless the person changed it. A whole record still names no dates. In a client component a copy without its
`createdAt` and `updatedAt` does, so leave out the dates you do not want there.

Two things to look at in your own seeds:

- The present time belongs in the field's `default` function. `partial={{ at: dayjs() }}` was dropped until now; from now
  on it gives every press the moment the page was drawn.
- A day given as text is midnight in UTC: `"2026-03-15"` is 14 March in New York.

API-compatible: `NewOption` has one more optional field, `seedDates`, which `Model.NewWrapper` and `Load.Edit` fill in,
and `DraftState` one more, `drafted`.
