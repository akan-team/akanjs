---
"akanjs": patch
---

What somebody types into an edit form after pressing save, while the answer is on its way, is no longer lost. The save went through, the form closed, and those words were in neither the record nor a draft. They are now kept as the draft of that record, as it was saved, and the next time its form is opened they are there again. Where somebody else had saved the same field since the form was opened, they are offered instead of being put over that person's words. Only the fields that differ from what was saved count as unsaved. Nothing else changes at the save: the dialog closes, and `onSubmit` goes where it did. A form that `onSubmit="reset"` opens again still holds the words itself. Nothing is kept with `draft={false}`, and nothing of a new form, where the rest of a sentence would be offered as another record.
