---
"akanjs": patch
"@akanjs/devkit": patch
---

A form that stood open no longer puts back what others changed meanwhile. `update<Model>InForm` and `submit<Model>` sent
every field as it was when the form opened, so saving a new title also wrote the old text back over a colleague's, and
neither of them saw it. A save now names the fields that changed since the form opened, and the server writes those
alone. This holds for every form opened by `new<Model>` or `edit<Model>`, with nothing to write in the app.

- Guards, `_preUpdate`, `_postUpdate` and the save hooks still get a whole form: the fields its person left alone carry
  what is stored by then. One of these is written only when a hook changes it.
- Hidden and secret values a form never receives are kept. Until now such a form wrote them back empty. Setting one with
  its generated setter still changes or clears it.
- A list or an embedded value counts as one field. A changed one is written whole, as before.
- A restored draft of a stored record brings back only the fields its person had changed. It filled in the whole form as
  it was, so going on from an older draft put back what others had changed since.
- An older app still sends its whole form to a newer server, and a newer app its whole form to an older one; both are
  taken as before. The names travel beside `data` in the body, where an older server reads nothing.
- An agent's `update<Model>` tool requires no field any more: it sends the ones to change, and the others keep their
  values.
- `merge<Model>` writes only the fields it is given. It sent the others empty, and failed when a required one was
  missing.

When two people change the same field, the later save stays, as before. An app that would rather ask passes
`refuseOverwrite: true` to `submit<Model>` or `update<Model>InForm`: the save is refused once with
`base.error.changedWhileEditing`, which names the field, and saving again replaces the other value.

API-compatible: `refuseOverwrite` in the options of the generated form saves, `FetchPolicy.changed` with its type
`ChangedFields`, `changed` in `DraftRecord` and in `DraftState.pending`, `base.error.changedWhileEditing` and
`base.error.changedMeanwhile`, which a caller without a form gets, are new.

API-compatible: `serializeCarried` and `InputParser.isRequired` in `akanjs/constant`, `ServiceUpdateOption` and the
third, optional parameter of a database service's `__update` are new. A test that checks the exact arguments of a mocked
`fetch.update<Model>` sees a third one, `{ changed }`, from a form save.
