---
"@akanjs/code": patch
"@akanjs/devkit": patch
---

An approval in `akan code` shows all it covers. The prompt named a file or the first 200 characters of a command, so a
person said yes to content they had not seen. It now shows the start of it, with the number of lines that are left, and
`v` opens the rest: the whole command, the path and the content of a `write`, the old and the new text of an edit (also
of one that names its lines by number), and every field of any other tool.

Nothing in it is masked. A character that draws nothing or turns the text around is written out as `⟨U+202E⟩`, and an
input over 100,000 characters is cut and says by how much.

A host over `--rpc` finds it in `request.input` of the `approval` frame, a list of `{ label, text }`. A host that does
not know the field shows the `summary` it shows today.
