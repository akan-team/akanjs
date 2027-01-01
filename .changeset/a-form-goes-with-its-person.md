---
"akanjs": patch
---

An open form no longer keeps the words of somebody who left the page. When another person signed in, in this tab or another, or the person signed out, what had been typed stayed in the form, and the next one could read it and save it under their own name.

- The form is now back as it opened: a new form with the values it was given, the form of a stored record with that record, so Save still updates it. A dialog somebody opened (`Model.New`, `Model.Edit`, `Model.EditModal`, `Model.ViewEditModal`) closes, a form that the page brings (`Load.Edit`) stays on screen, and what the page brings for the next person wins.
- A draft on offer, an upload or a save on its way no longer reaches the form of the next person.
- Nothing is emptied when a visitor signs in, when a session is renewed, gains a role or ends by itself and the same person comes back.
- A visitor whose token carries an id of its own counts as a person, so their form is emptied as they sign in. An app that wants to keep those words reads the form before `setAuth` and sets it again right after.
- An app that calls `resetAuth()` for a session that ended by itself now empties its open forms as well: `resetAuth({ sessionEnded: true })` keeps them, and the drafts, for the same person coming back.
- A token that holds the records `user` and `admin` names both people, as one with `self` and `me` does: an admin who signs in as a user too, or leaves that account, moves nothing on the page.
- State that an app keeps in its stores beside the forms is still its own to clear on `akan:auth`.
