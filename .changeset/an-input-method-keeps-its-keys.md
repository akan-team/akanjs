---
"akanjs": patch
"use-agentic": patch
---

Typing Japanese or Chinese no longer closes what it is typed into. Escape cancels a conversion, and the arrows and Tab
walk its candidates; dialogs, sheets, menus, the search of a `Select`, the inputs, `Field.Tags` and the agent chat took
these keys for their own, so a dialog closed with what was typed in it.

The agent chat:

- A message waits for the file that is still being read: Send is off and Enter sends nothing until then. It used to go
  without the file, which then went out with the next one. A file still being read at `/new` is dropped, and one whose
  reading takes too long can be taken off by the button on its chip. A `Composer` of your own hands that button
  `onRemovePending`.
- Cells copied from a spreadsheet are pasted as their text. The picture that comes with them on the clipboard was
  attached in its place. A screenshot and a copied file are attached as before.
- An approval, a question and a form the agent waits for are read out by a screen reader, also when the app draws
  these cards itself through `page/_overrides.tsx`. So is an approval in the embedded view of an MCP app.

The chosen option of a `Select` and a `Switch` that is off can be seen in both themes. The option is drawn on a tint of
`--primary` instead of `--success`, and the switch has an edge and a knob in `--muted-foreground`.

`httpRunner` of `use-agentic` reads an event stream whose lines end in CRLF or CR, which some servers write by default.
Every answer of such a server ended as an error.

API-compatible: `ComposerProps` and the props of `AgentAttachments` gain the optional `onRemovePending`.
