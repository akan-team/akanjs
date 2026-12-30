---
"akanjs": patch
---

The forms of a model keep what somebody typed, and open for nobody who did not ask.

**Editors**

- A form closes with its page. Someone who left a page with a `Model.New` dialog open, by a link or the back button, met that dialog again on the next page that had one. The dialog of `Model.Edit` opened by itself after going from the edit page of a record to a list that can edit it, and after leaving the list before the record was there.
- In a native app, going back from one edit page to another of the same model shows a form again. Nothing was shown there, or a new form held what the page opened over it had. A page whose form is still the one that was left shows it as it was, with the secret fields that no draft keeps.

**Drafts**

- An older draft on offer above the form stays until somebody takes or drops it. Typing into the form replaced it, and a file that had just been uploaded could remove it. What is typed beside it is now kept with it. Taking the older draft no longer empties a secret field that was typed since.
- A text in an `.optional()` field that was typed and cleared again leaves no draft, and an update does not name that field any more.
- Saving or clearing a form leaves the draft that another tab wrote for the same form.
- A change that was taken back while its save was on the way is not brought back when the save fails.

API-compatible: existing code keeps compiling. `DraftState` has one more optional field in `pending`, and the internal draft store one more method.
