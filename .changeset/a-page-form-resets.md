---
"akanjs": patch
---

`onSubmit="reset"` opens the form of a page again. With `type="form"` the form was gone after the save, and the page stayed empty until somebody left it. Now a new form is there at once with the values the page gave it, and the next save makes a record of its own; a record is there as it was saved. The save button keeps the focus, and what somebody types while a slow save is still under way stays in the form. A dialog closes as before.

When one signed-in person follows another on a page with a form, what the second one types there is kept as a draft like any other. The form was emptied for them, but their own words were lost when they went on and came back.
