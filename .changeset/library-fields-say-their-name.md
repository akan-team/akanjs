---
"akanjs": patch
---

A screen reader hears the label of every field in `libs/shared/ui`. `Field.Img`, `Imgs`, `File`, `Files` and
`Coordinate` are groups named by their label, the box of `Field.Postcode` and the text box of `Field.Rich` carry it with
the description, and `Editor.Rich` outside a field takes `aria-label`. The postcode box opens with Enter or Space too.

`Field.Shell` draws the label and description and names the control inside it, for a field an app or library makes itself.

A `Select` with `searchable` is one combobox, the box typed in. The box around it had the role as well, without a word
of what was typed: a test that looks for the chosen words in `[role=combobox]` finds them in its parent.

"New Tag" in `Field.Tags` and "From" and "To" in `Field.DateRange` follow the language of the page.

`LexicalDemo` and its page `/lexicalDemo` leave `libs/shared`: every app that uses the library served the page in
development.

API-breaking: `LexicalDemo` is no longer exported by `@libs/shared/ui`. API-compatible: `Field.Shell` is new.
