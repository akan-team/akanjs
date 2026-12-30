---
"akanjs": patch
---

The drafts of a form keep what somebody typed.

- An older draft on offer above the form stays until somebody takes or drops it. Typing into the form replaced it, and a file that had just been uploaded could remove it. What is typed beside it is now kept with it, and counts as written when it was typed. Taking the older draft no longer empties a secret field that was typed since.
- A text in an `.optional()` field that was typed and cleared again leaves no draft, and an update does not name that field any more.
- Saving or clearing a form leaves the draft that another tab wrote for the same form.
- A form saved while an older draft was on offer leaves no draft, also when another form was opened before the server answered.
- A change that was taken back while its save was on the way is not brought back when the save fails.

API-compatible: existing code keeps compiling. `DraftState` has one more optional field in `pending`, and the internal draft store two more methods.
