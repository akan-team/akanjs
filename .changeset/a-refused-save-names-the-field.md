---
"akanjs": patch
---

A save or a removal that the server refuses says the same beside its button as in the message on top. In the dialogs of
`Model.New`, `Model.Edit` and `Model.Remove`, a value that is taken read "{field} is already in use." and now reads
"code is already in use.". A guard's refusal and a failure the server hides were shown there in the English of the
server's log, and now have the text of the person's language.

`onError` of a `Button` and of a generated write takes the values of the text as a second argument.

API-compatible: `onError` gains an optional second argument, and a callback that takes the key alone still fits. One whose own second
parameter is of another kind, such as a number of seconds, no longer typechecks: wrap it, `(key) => notify(key)`.
